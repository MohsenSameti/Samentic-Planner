import type { Locator, Page } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, password, openSidebar, closeSidebar } from './test/e2e'
import type { Project, Task, TaskRangeResponse } from './types'

const labels = {
  en: { edit: 'Edit', save: 'Save', cancel: 'Cancel', repeat: 'Recurring task', stop: 'Stop after this occurrence', stopTitle: 'Stop recurrence', delete: 'Delete', confirm: 'Confirm Delete', futureDelete: 'Also delete all future occurrences' },
  fa: { edit: 'ویرایش', save: 'ذخیره', cancel: 'انصراف', repeat: 'کار تکرارشونده', stop: 'توقف پس از این رخداد', stopTitle: 'توقف تکرار', delete: 'حذف', confirm: 'تأیید حذف', futureDelete: 'همهٔ رخدادهای آینده نیز حذف شوند' },
} as const

async function prepare(page: Page, language: 'en' | 'fa' = 'en'): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'))
  expect((await page.request.post('/api/auth/setup', { data: { password } })).status()).toBe(201)
  expect((await page.request.put('/api/settings', { data: { weekStart: 1, calendar: language === 'fa' ? 'jalali' : 'gregorian' } })).ok()).toBe(true)
  await page.addInitScript(value => localStorage.setItem('planner.language', value), language)
}

async function seed(page: Page, title: string, status: Task['status'] = 'active', date = '2026-05-13', projectId = 'default'): Promise<Task> {
  const response = await page.request.post('/api/tasks', { data: { title, date, description: 'Source requirements', notes: 'Source progress', projectId, status } })
  expect(response.status()).toBe(201)
  return await response.json() as Task
}

async function readRange(page: Page, start: string, end: string): Promise<Task[]> {
  const response = await page.request.get(`/api/tasks?start=${start}&end=${end}`)
  expect(response.ok()).toBe(true)
  return (await response.json() as TaskRangeResponse).tasks
}

async function readWeek(page: Page): Promise<Task[]> {
  return readRange(page, '2026-05-11', '2026-05-17')
}

async function expectFits(page: Page, dialog?: Locator): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  if (dialog) {
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    const bounds = await dialog.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  }
}

for (const language of ['en', 'fa'] as const) {
  test(`${language}: recurrence editor, scopes and confirmed stop fit the planner`, async ({ page }, testInfo) => {
    if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
    await prepare(page, language)
    const source = await seed(page, 'Browser routine')
    const text = labels[language]
    await page.goto('/')
    await page.getByRole('button', { name: `${text.edit}: Browser routine`, exact: true }).click()
    let editor = page.getByRole('dialog')
    await expect(editor.getByRole('button', { name: text.save, exact: true })).toBeInViewport()
    await editor.locator('#task-repeat').selectOption('weekly')
    await expect(editor.locator('#task-repeat-weekday')).toHaveValue('3')
    await editor.locator('#task-repeat').selectOption('monthly')
    await expect(editor.locator('#task-repeat-day')).toHaveValue('13')
    await editor.locator('#task-repeat').selectOption('daily')
    await expectFits(page, editor)
    await editor.getByRole('button', { name: text.save, exact: true }).click()
    await expect(editor).toHaveCount(0)
    let rows = await readWeek(page)
    expect(rows).toHaveLength(5)
    expect(rows.find(task => task.id === source.id)).toMatchObject({ date: source.date, notes: source.notes, status: source.status, sortOrder: source.sortOrder })
    expect(rows.filter(task => task.id !== source.id).every(task => task.notes === '' && task.status === 'active')).toBe(true)
    const seriesId = rows.find(task => task.id === source.id)?.recurrence?.seriesId
    expect(seriesId).toBeDefined()
    await page.reload()
    await expect(page.getByRole('img', { name: text.repeat, exact: true })).toHaveCount(5)
    const generatedWeekResponse = page.waitForResponse(response => {
      const url = new URL(response.url())
      return response.request().method() === 'GET' && url.pathname === '/api/tasks' && url.searchParams.get('start') === '2026-05-18'
    })
    await page.getByRole('button', { name: language === 'en' ? 'Next week' : 'هفتهٔ بعد', exact: true }).click()
    expect((await generatedWeekResponse).ok()).toBe(true)
    await expect(page.getByRole('img', { name: text.repeat, exact: true })).toHaveCount(7)
    const generatedWeek = (await readRange(page, '2026-05-18', '2026-05-24')).filter(task => task.recurrence?.seriesId === seriesId)
    expect(generatedWeek).toHaveLength(7)
    const generatedIdentities = generatedWeek.map(task => task.id).sort()
    await page.getByRole('button', { name: language === 'en' ? 'Previous week' : 'هفتهٔ قبل', exact: true }).click()
    await expect(page.getByRole('img', { name: text.repeat, exact: true })).toHaveCount(5)
    const card = page.locator('.task-card').filter({ has: page.getByRole('button', { name: `${text.edit}: Browser routine`, exact: true }) }).first()
    await card.locator('.task-menu-btn').click()
    await expect(page.getByRole('menuitem', { name: language === 'en' ? 'Move to...' : 'انتقال به…' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.locator('.day-column.today').getByRole('button', { name: `${text.edit}: Browser routine`, exact: true }).click()
    editor = page.getByRole('dialog')
    await expect(editor.locator('#task-date')).toBeDisabled()
    if (language === 'fa') await expect(editor.locator('#task-date')).toHaveValue(/1405-02-23/)
    await expect(editor.locator('#task-repeat')).toBeDisabled()
    await editor.locator('#task-title').fill('Instance-only browser routine')
    await expect(editor.getByRole('button', { name: text.save, exact: true })).toBeInViewport()
    await expectFits(page, editor)
    await testInfo.attach(`recurrence-${language}-${testInfo.project.name}-editor.png`, { body: await page.screenshot({ path: join(tmpdir(), `phase5-recurrence-${language}-${testInfo.project.name}-editor.png`) }), contentType: 'image/png' })
    await editor.getByRole('button', { name: text.save, exact: true }).click()
    await expect(editor).toHaveCount(0)
    rows = await readWeek(page)
    let seriesRows = rows.filter(task => task.recurrence?.seriesId === seriesId)
    expect(seriesRows.find(task => task.date === source.date)?.title).toBe('Instance-only browser routine')
    expect(seriesRows.filter(task => task.date > source.date).every(task => task.title === 'Browser routine')).toBe(true)

    await page.locator('.day-column.today').getByRole('button', { name: `${text.edit}: Instance-only browser routine`, exact: true }).click()
    editor = page.getByRole('dialog')
    await editor.locator('#task-scope').selectOption('future')
    await expect(editor.locator('#task-repeat')).toBeEnabled()
    await editor.locator('#task-title').fill('Series browser routine')
    await editor.getByRole('button', { name: text.save, exact: true }).click()
    await expect(editor).toHaveCount(0)
    rows = await readWeek(page)
    seriesRows = rows.filter(task => task.recurrence?.seriesId === seriesId)
    expect(seriesRows).toHaveLength(5)
    expect(seriesRows.every(task => task.title === 'Series browser routine')).toBe(true)
    const updatedFuture = (await readRange(page, '2026-05-18', '2026-05-24')).filter(task => task.recurrence?.seriesId === seriesId)
    expect(updatedFuture.map(task => task.id).sort()).toEqual(generatedIdentities)
    expect(updatedFuture.every(task => task.title === 'Series browser routine' && task.status === 'active' && task.notes === '')).toBe(true)

    await page.locator('.day-column.today').getByRole('button', { name: `${text.edit}: Series browser routine`, exact: true }).click()
    editor = page.getByRole('dialog')
    await editor.locator('#task-scope').selectOption('future')
    await editor.locator('#task-notes').fill('Only source notes')
    await editor.getByRole('button', { name: text.save, exact: true }).click()
    await expect(editor).toHaveCount(0)
    rows = await readWeek(page)
    expect(rows.find(task => task.id === source.id)?.notes).toBe('Only source notes')
    expect(rows.filter(task => task.recurrence?.seriesId === seriesId && task.id !== source.id).every(task => task.notes === '')).toBe(true)

    await page.locator('.day-column.today').getByRole('button', { name: `${text.edit}: Series browser routine`, exact: true }).click()
    await page.locator('[data-stop-recurrence]').click()
    const confirmation = page.getByRole('dialog', { name: text.stopTitle, exact: true })
    await expectFits(page, confirmation)
    await testInfo.attach(`recurrence-${language}-${testInfo.project.name}-stop-confirmation.png`, { body: await page.screenshot({ path: join(tmpdir(), `phase5-recurrence-${language}-${testInfo.project.name}-stop-confirmation.png`) }), contentType: 'image/png' })
    await confirmation.getByRole('button', { name: text.cancel, exact: true }).click()
    expect((await readWeek(page)).filter(task => task.recurrence?.seriesId === seriesId)).toHaveLength(5)
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.locator('[data-stop-recurrence]').click()
    await page.locator('[data-confirm-stop]').click()
    await expect(confirmation).toHaveCount(0)
    expect((await readWeek(page)).filter(task => task.recurrence?.seriesId === seriesId).map(task => task.id)).toEqual([source.id])
    expect((await readRange(page, '2026-05-18', '2026-05-24')).filter(task => task.recurrence?.seriesId === seriesId)).toHaveLength(0)
    await page.getByRole('dialog').getByRole('button', { name: text.cancel, exact: true }).click()
    await page.reload()
    await expect(page.getByRole('img', { name: text.repeat, exact: true })).toHaveCount(1)
    await expect(page.locator('html')).toHaveAttribute('dir', language === 'fa' ? 'rtl' : 'ltr')
    await expectFits(page)
    await testInfo.attach(`recurrence-${language}-${testInfo.project.name}-board.png`, { body: await page.screenshot({ path: join(tmpdir(), `phase5-recurrence-${language}-${testInfo.project.name}-board.png`) }), contentType: 'image/png' })
  })
}

test('new recurring save recovers a lost enable response with the original source', async ({ page }) => {
  await prepare(page)
  await page.goto('/')
  await page.locator('.day-column.today .add-task-btn').click()
  await page.locator('.day-column.today .quick-add-expand-btn').click()
  const editor = page.getByRole('dialog')
  await editor.locator('#task-title').fill('Retry-safe browser routine')
  await editor.locator('#task-repeat').selectOption('daily')
  const operations: string[] = []
  await page.route('**/api/recurrence-sources/*/enable', async route => {
    operations.push(route.request().url())
    const committed = await route.fetch()
    expect(committed.ok()).toBe(true)
    await route.fulfill({ status: 503, json: { error: 'Discarded committed response' } })
  })
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(editor.getByRole('alert')).toContainText('Try again')
  await expect(editor.locator('fieldset')).toHaveAttribute('disabled', '')
  await expect(editor.getByRole('textbox', { name: 'Task', exact: true })).toBeDisabled()
  await expect(editor.locator('#task-repeat')).toBeDisabled()
  expect((await readWeek(page)).filter(task => task.title === 'Retry-safe browser routine')).toHaveLength(5)
  await page.getByRole('button', { name: 'Dismiss error', exact: true }).click()
  await page.unroute('**/api/recurrence-sources/*/enable')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(editor).toHaveCount(0)
  expect(new Set(operations).size).toBe(1)
  await page.reload()
  await expect(page.getByRole('img', { name: 'Recurring task', exact: true })).toHaveCount(5)
  expect((await readWeek(page)).filter(task => task.title === 'Retry-safe browser routine')).toHaveLength(5)
})

test('recurring delete choice resets and indicators include every lifecycle status', async ({ page }) => {
  await prepare(page)
  for (const status of ['active', 'completed', 'skipped', 'cancelled'] as const) {
    const source = await seed(page, `Routine ${status}`, status)
    expect((await page.request.post(`/api/tasks/${source.id}/recurrence`, { data: { rule: { kind: 'weekly', weekday: 3 }, localEnableDate: source.date } })).ok()).toBe(true)
  }
  await page.goto('/')
  await expect(page.getByRole('img', { name: 'Recurring task', exact: true })).toHaveCount(3)
  await page.locator('.day-column.today .day-header-text').click()
  await page.locator('.cancelled-tray-toggle').click()
  await expect(page.getByRole('img', { name: 'Recurring task', exact: true })).toHaveCount(4)
  await page.getByRole('button', { name: 'Delete: Routine cancelled', exact: true }).click()
  let confirmation = page.getByRole('dialog', { name: 'Confirm Delete', exact: true })
  await expect(confirmation.getByRole('checkbox', { name: 'Also delete all future occurrences' })).not.toBeChecked()
  await confirmation.getByRole('checkbox').check()
  await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Delete: Routine cancelled', exact: true }).click()
  confirmation = page.getByRole('dialog', { name: 'Confirm Delete', exact: true })
  await expect(confirmation.getByRole('checkbox')).not.toBeChecked()
  await confirmation.getByRole('checkbox').check()
  await expectFits(page, confirmation)
  await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(confirmation).toHaveCount(0)
  expect((await readWeek(page)).some(task => task.title === 'Routine cancelled')).toBe(false)
  await page.reload()
  await expect(page.getByRole('img', { name: 'Recurring task', exact: true })).toHaveCount(3)
})


test('monthly recurrence clamps at the short month and resumes after reload', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
  await prepare(page)
  const source = await seed(page, 'Month-end routine', 'active', '2026-01-31')
  const enabled = await page.request.post(`/api/tasks/${source.id}/recurrence`, {
    data: { rule: { kind: 'monthly', day: 31 }, localEnableDate: '2026-04-01' },
  })
  expect(enabled.ok()).toBe(true)

  await page.goto('/')
  await expect(page.getByRole('navigation', { name: 'Week navigation', exact: true })).toBeVisible()
  for (const start of ['2026-05-04', '2026-04-27']) {
    const response = page.waitForResponse(request => {
      const url = new URL(request.url())
      return request.request().method() === 'GET' && url.pathname === '/api/tasks'
        && url.searchParams.get('start') === start
    })
    await page.getByRole('button', { name: 'Previous week', exact: true }).click()
    expect((await response).ok()).toBe(true)
  }
  await expect(page.getByText('Month-end routine', { exact: true })).toBeVisible()
  await expect(page.locator('.day-column').filter({ hasText: '30' }).getByText('Month-end routine', { exact: true })).toHaveCount(1)
  await page.getByText('Month-end routine', { exact: true }).scrollIntoViewIfNeeded()
  await testInfo.attach('monthly-short-month.png', { body: await page.screenshot({ path: join(tmpdir(), `phase5-monthly-short-month-${testInfo.project.name}.png`) }), contentType: 'image/png' })

  const april = await readRange(page, '2026-04-27', '2026-05-03')
  expect(april.filter(task => task.title === 'Month-end routine').map(task => task.date)).toEqual(['2026-04-30'])
  const may = await readRange(page, '2026-05-25', '2026-05-31')
  expect(may.filter(task => task.title === 'Month-end routine').map(task => task.date)).toEqual(['2026-05-31'])

  const reloadWeek = page.waitForResponse(response => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname === '/api/tasks'
      && url.searchParams.get('start') === '2026-05-11'
  })
  await page.reload()
  expect((await reloadWeek).ok()).toBe(true)
  const afterReload = [
    ...await readRange(page, '2026-04-27', '2026-05-03'),
    ...await readRange(page, '2026-05-25', '2026-05-31'),
  ]
  expect(afterReload.filter(task => task.title === 'Month-end routine').map(task => task.date)).toEqual(['2026-04-30', '2026-05-31'])
  for (const start of ['2026-05-18', '2026-05-25']) {
    const response = page.waitForResponse(result => {
      const url = new URL(result.url())
      return result.request().method() === 'GET' && url.pathname === '/api/tasks'
        && url.searchParams.get('start') === start
    })
    await page.getByRole('button', { name: 'Next week', exact: true }).click()
    expect((await response).ok()).toBe(true)
  }
  const resumedCard = page.locator('.day-column').last().getByText('Month-end routine', { exact: true })
  await expect(resumedCard).toHaveCount(1)
  await resumedCard.scrollIntoViewIfNeeded()
  await expectFits(page)
  await testInfo.attach('monthly-resumed-day.png', { body: await page.screenshot({ path: join(tmpdir(), `phase5-monthly-resumed-${testInfo.project.name}.png`) }), contentType: 'image/png' })
})

test('real backend rule changes, tombstones, future deletion and stopping keep date boundaries', async ({ page }) => {
  await prepare(page)
  const source = await seed(page, 'Boundary routine', 'active', '2026-05-11')
  const enabled = await page.request.post(`/api/tasks/${source.id}/recurrence`, {
    data: { rule: { kind: 'daily' }, localEnableDate: '2026-05-11' },
  })
  expect(enabled.ok()).toBe(true)
  const current = await readWeek(page)
  const anchor = current.find(task => task.title === 'Boundary routine' && task.date === '2026-05-13')
  const matchingLater = current.find(task => task.title === 'Boundary routine' && task.date === '2026-05-15')
  expect(anchor).toBeDefined()
  expect(matchingLater).toBeDefined()
  const localEdit = await page.request.put(`/api/tasks/${matchingLater!.id}/recurrence`, {
    data: { scope: 'occurrence', changes: { status: 'completed', notes: 'Keep this progress' } },
  })
  expect(localEdit.ok()).toBe(true)
  const ruleChange = await page.request.put(`/api/tasks/${anchor!.id}/recurrence`, {
    data: { scope: 'future', changes: { title: 'Friday boundary routine' }, rule: { kind: 'weekly', weekday: 5 } },
  })
  expect(ruleChange.ok()).toBe(true)

  const seriesId = anchor!.recurrence?.seriesId
  expect(seriesId).toBeDefined()
  const changedWeek = await readWeek(page)
  const changedRows = changedWeek.filter(task => task.recurrence?.seriesId === seriesId)
  expect(changedRows.map(task => task.date)).toEqual(['2026-05-11', '2026-05-12', '2026-05-13', '2026-05-15'])
  expect(changedRows.filter(task => task.date < anchor!.date).every(task => task.title === 'Boundary routine')).toBe(true)
  expect(changedRows.find(task => task.date === '2026-05-13')?.title).toBe('Friday boundary routine')
  expect(changedRows.find(task => task.date === '2026-05-15')).toMatchObject({ title: 'Friday boundary routine', status: 'completed', notes: 'Keep this progress' })

  const future = await readRange(page, '2026-05-18', '2026-05-24')
  const generated = future.find(task => task.title === 'Friday boundary routine')
  expect(generated?.date).toBe('2026-05-22')
  expect(generated?.notes).toBe('')
  const deleted = await page.request.delete(`/api/tasks/${generated!.id}`)
  expect(deleted.ok()).toBe(true)
  expect((await readRange(page, '2026-05-18', '2026-05-24')).some(task => task.id === generated!.id)).toBe(false)
  expect((await readRange(page, '2026-05-18', '2026-05-24')).some(task => task.date === '2026-05-22' && task.title === 'Friday boundary routine')).toBe(false)

  const deleteSource = await seed(page, 'Past delete boundary', 'active', '2026-05-11')
  expect((await page.request.post(`/api/tasks/${deleteSource.id}/recurrence`, {
    data: { rule: { kind: 'daily' }, localEnableDate: '2026-05-11' },
  })).ok()).toBe(true)
  const deleteRows = (await readWeek(page)).filter(task => task.title === 'Past delete boundary')
  const deleteAnchor = deleteRows.find(task => task.date === '2026-05-12')
  expect(deleteAnchor).toBeDefined()
  const futureDelete = await page.request.delete(`/api/tasks/${deleteAnchor!.id}/recurrence`, { data: { scope: 'future' } })
  expect(futureDelete.ok()).toBe(true)
  expect((await readWeek(page)).filter(task => task.title === 'Past delete boundary').map(task => task.date)).toEqual(['2026-05-11'])

  const stopSource = await seed(page, 'Past stop boundary', 'active', '2026-05-11')
  expect((await page.request.post(`/api/tasks/${stopSource.id}/recurrence`, {
    data: { rule: { kind: 'daily' }, localEnableDate: '2026-05-11' },
  })).ok()).toBe(true)
  const stopResponse = await page.request.post(`/api/tasks/${stopSource.id}/recurrence/stop`, { data: {} })
  expect(stopResponse.ok()).toBe(true)
  expect((await readWeek(page)).filter(task => task.title === 'Past stop boundary').map(task => task.date)).toEqual(['2026-05-11'])
  expect((await readRange(page, '2026-05-18', '2026-05-24')).some(task => task.title === 'Past stop boundary')).toBe(false)

  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  await expectFits(page)
})

test('project deletion detaches existing recurrence rows and future templates', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
  await prepare(page)
  const projectResponse = await page.request.post('/api/projects', { data: { name: 'Routine project', color: '#3498DB' } })
  expect(projectResponse.status()).toBe(201)
  const project = await projectResponse.json() as Project
  const source = await seed(page, 'Project routine', 'active', '2026-05-13', project.id)
  const enabled = await page.request.post(`/api/tasks/${source.id}/recurrence`, {
    data: { rule: { kind: 'daily' }, localEnableDate: source.date },
  })
  expect(enabled.ok()).toBe(true)
  const enabledSource = await enabled.json() as Task
  const seriesId = enabledSource.recurrence?.seriesId
  expect(seriesId).toBeDefined()
  const initial = await readWeek(page)
  expect(initial.filter(task => task.recurrence?.seriesId === seriesId)).toHaveLength(5)

  await page.goto('/')
  await openSidebar(page)
  const sidebar = page.getByRole('complementary')
  await sidebar.getByRole('button', { name: `Edit ${project.name}`, exact: true }).click()
  await page.getByRole('dialog', { name: 'Edit Project', exact: true }).getByRole('button', { name: 'Delete', exact: true }).click()
  const confirmation = page.getByRole('dialog').last()
  await expect(confirmation).toContainText('5 tasks will be moved to no project.')
  const deleted = page.waitForResponse(response => new URL(response.url()).pathname === `/api/projects/${project.id}` && response.request().method() === 'DELETE')
  await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
  expect((await deleted).ok()).toBe(true)

  const existing = (await readWeek(page)).filter(task => task.recurrence?.seriesId === seriesId)
  expect(existing).toHaveLength(5)
  expect(existing.every(task => task.projectId === '')).toBe(true)
  const future = (await readRange(page, '2026-05-18', '2026-05-24')).filter(task => task.recurrence?.seriesId === seriesId)
  expect(future).toHaveLength(7)
  expect(future.every(task => task.projectId === '')).toBe(true)
  const futureIds = future.map(task => task.id).sort()
  await page.reload()
  const afterReload = (await readRange(page, '2026-05-18', '2026-05-24')).filter(task => task.recurrence?.seriesId === seriesId)
  expect(afterReload.map(task => task.id).sort()).toEqual(futureIds)
  expect(afterReload.every(task => task.projectId === '')).toBe(true)
  await expectFits(page)
})

test('recurring priority and project filtering preserve occurrence identity while one-off moves still work', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
  await prepare(page)
  const source = await seed(page, 'Ordered routine')
  expect((await page.request.post(`/api/tasks/${source.id}/recurrence`, { data: { rule: { kind: 'weekly', weekday: 3 }, localEnableDate: source.date } })).ok()).toBe(true)
  const peer = await seed(page, 'One-off peer')
  await page.goto('/')
  const today = page.locator('.day-column.today')
  const routine = today.locator('.task-card').filter({ has: page.getByRole('button', { name: 'Edit: Ordered routine', exact: true }) })
  await expect(routine).toBeVisible()
  const transfer = await page.evaluateHandle(() => new DataTransfer())
  await routine.dispatchEvent('dragstart', { dataTransfer: transfer })
  const otherDay = page.locator('.day-column').nth(3)
  await otherDay.dispatchEvent('dragover', { dataTransfer: transfer, clientY: 200 })
  await otherDay.dispatchEvent('drop', { dataTransfer: transfer, clientY: 200 })
  await routine.dispatchEvent('dragend', { dataTransfer: transfer })
  await transfer.dispose()
  expect((await readWeek(page)).find(task => task.id === source.id)?.date).toBe(source.date)

  await routine.getByRole('button', { name: 'Task actions: Ordered routine', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Move down: Ordered routine', exact: true }).click()
  await expect(page.locator('.priority-announcement')).toHaveText('Moved down: Ordered routine')
  await expect(today.locator('.task-title')).toHaveText(['One-off peer', 'Ordered routine'])
  const orderedRows = await readWeek(page)
  expect(orderedRows.find(task => task.id === source.id)!.sortOrder).toBeGreaterThan(orderedRows.find(task => task.id === peer.id)!.sortOrder)

  const identity = orderedRows.map(task => task.id).sort()
  await openSidebar(page)
  await page.getByRole('complementary').getByRole('button', { name: /^General/ }).click()
  await closeSidebar(page)
  await expect(page.locator('.project-filter-indicator')).toContainText('General')
  await expect(today.locator('.task-title')).toHaveText(['One-off peer', 'Ordered routine'])
  await page.getByRole('button', { name: 'Clear filter', exact: true }).click()
  await page.reload()
  await expect(page.getByRole('img', { name: 'Recurring task', exact: true })).toHaveCount(1)
  expect((await readWeek(page)).map(task => task.id).sort()).toEqual(identity)
  await expect(page.locator('.day-column.today .task-title')).toHaveText(['One-off peer', 'Ordered routine'])

  await page.getByRole('button', { name: 'Task actions: One-off peer', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Move to...', exact: true }).click()
  const move = page.getByRole('dialog', { name: 'Move Task', exact: true })
  await move.locator('#move-date').fill('2026-05-14')
  await move.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(move).toHaveCount(0)
  await expect(page.locator('.day-column.today .task-title')).toHaveText(['Ordered routine'])
  const rows = await readWeek(page)
  expect(rows.find(task => task.id === peer.id)?.date).toBe('2026-05-14')
  expect(rows.find(task => task.id === source.id)).toMatchObject({ date: source.date, recurrence: { seriesId: orderedRows.find(task => task.id === source.id)?.recurrence?.seriesId } })
  await expectFits(page)
})
