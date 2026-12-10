import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, openPlanner, openSidebar, closeSidebar } from './test/e2e'

test('creates a project and persists a task through editing and completion', async ({ page }) => {
  await openPlanner(page)
  await openSidebar(page)
  await page.getByRole('button', { name: 'Add Project', exact: true }).click()
  const projectDialog = page.getByRole('dialog', { name: 'Add Project' })
  await projectDialog.getByLabel('Name', { exact: true }).fill('Launch checklist')
  await projectDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(projectDialog).toBeHidden()
  await expect(page.getByRole('complementary').getByRole('button', { name: /^Launch checklist/ })).toBeVisible()
  await closeSidebar(page)

  // The current day stays in the visible week, regardless of the start-of-week setting.
  // Clicking "+" focuses inline quick-add; Shift+Enter opens the full modal pre-filled.
  const todayCol = page.locator('.day-column.today')
  await todayCol.getByRole('button', { name: 'Add task', exact: true }).click()
  const quickAddInput = todayCol.getByRole('textbox', { name: 'Quick-add task', exact: true })
  await expect(quickAddInput).toBeFocused()
  await quickAddInput.fill('Prepare release')
  await quickAddInput.press('Shift+Enter')

  const taskDialog = page.getByRole('dialog', { name: 'Add Task', exact: true })
  await expect(taskDialog.getByLabel('Task', { exact: true })).toHaveValue('Prepare release')
  await taskDialog.getByLabel('Description', { exact: true }).fill('Check the browser suite')
  await taskDialog.getByLabel('Task notes', { exact: true }).fill('Initial observations\nWork in progress')
  await taskDialog.getByLabel('Project', { exact: true }).selectOption({ label: 'Launch checklist' })
  await taskDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(taskDialog).toBeHidden()

  const originalCard = page.locator('.task-card').filter({ has: page.getByText('Prepare release', { exact: true }) })
  await expect(originalCard).toBeVisible()
  await expect(originalCard.getByText('Launch checklist', { exact: true })).toBeVisible()
  await page.reload()
  await expect(originalCard).toBeVisible()
  await expect(originalCard.getByText('Check the browser suite', { exact: true })).toBeVisible()

  await originalCard.getByRole('button', { name: 'Task actions' }).click()
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
  const editDialog = page.getByRole('dialog', { name: 'Edit Task', exact: true })
  await expect(editDialog.getByLabel('Task', { exact: true })).toHaveValue('Prepare release')
  await expect(editDialog.getByLabel('Task notes', { exact: true })).toHaveValue('Initial observations\nWork in progress')
  await editDialog.getByLabel('Task notes', { exact: true }).fill('Initial observations\nBrowser checks complete')
  await editDialog.getByLabel('Task', { exact: true }).fill('Release ready')
  await editDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(editDialog).toBeHidden()

  const updatedCard = page.locator('.task-card').filter({ has: page.getByText('Release ready', { exact: true }) })
  await expect(updatedCard).toBeVisible()
  const [saved] = await Promise.all([
    page.waitForResponse(response => response.url().includes('/api/tasks/') && response.request().method() === 'PUT'),
    updatedCard.getByRole('checkbox').click(),
  ])
  expect(saved.ok()).toBe(true)
  await expect(updatedCard.getByRole('checkbox')).toBeChecked()
  await page.reload()
  await expect(updatedCard.getByRole('checkbox')).toBeChecked()
  await expect(updatedCard.getByText('Launch checklist', { exact: true })).toBeVisible()
  await expect(originalCard).toHaveCount(0)
  await expect(updatedCard).not.toContainText('Browser checks complete')
  await updatedCard.locator('.task-content').click()
  await expect(editDialog.getByLabel('Task notes', { exact: true })).toHaveValue('Initial observations\nBrowser checks complete')
  await editDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
})

test('switches language, direction, calendar defaults, and persists the choice', async ({ page }) => {
  await openPlanner(page)
  await openSidebar(page)
  const sidebar = page.getByRole('complementary')
  const language = sidebar.getByRole('combobox', { name: 'Language', exact: true })

  const persianSettings = page.waitForResponse(response =>
    response.url().includes('/api/settings') && response.request().method() === 'PUT',
  )
  await language.selectOption('fa')
  await persianSettings
  await expect(page.locator('html')).toHaveAttribute('lang', 'fa')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(sidebar.getByRole('heading', { name: 'پروژه‌ها' })).toBeVisible()
  await expect(sidebar.getByRole('combobox', { name: 'تقویم' })).toHaveValue('jalali')
  await expect.poll(() => page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--font-body'),
  )).toContain('Vazirmatn')
  const viewportWidth = page.viewportSize()?.width ?? 0
  const sidebarBounds = await sidebar.boundingBox()
  expect(sidebarBounds).not.toBeNull()
  if (!sidebarBounds) throw new Error('Open Persian sidebar has no bounding box')
  expect(sidebarBounds.x + sidebarBounds.width).toBeCloseTo(viewportWidth, 0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1)

  await closeSidebar(page)
  await page.locator('.day-column.today .day-header-text').click()
  const daySummary = page.locator('.day-view-summary')
  await expect(daySummary).toContainText('در حال انجام')
  await expect(daySummary).toContainText('انجام‌شده')
  await expect(daySummary).toContainText('به‌تعویق‌افتاده')
  await expect(daySummary).toContainText('لغوشده')
  await page.getByRole('button', { name: 'بازگشت به هفته', exact: true }).click()

  const resetServerCalendar = await page.evaluate(async () => {
    const response = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ weekStart: 6, calendar: 'gregorian' }),
    })
    return response.status
  })
  expect(resetServerCalendar).toBe(200)
  const localeCalendarSync = page.waitForResponse(response =>
    response.url().includes('/api/settings') && response.request().method() === 'PUT',
  )
  await page.reload()
  await localeCalendarSync
  const persianSidebar = page.getByRole('complementary')
  if (await persianSidebar.evaluate(element => element.classList.contains('collapsed'))) {
    await page.getByRole('button', { name: 'باز و بسته کردن منو' }).click()
  }
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(persianSidebar.getByRole('combobox', { name: 'تقویم' })).toHaveValue('jalali')

  const manualCalendarSave = page.waitForResponse(response =>
    response.url().includes('/api/settings') && response.request().method() === 'PUT',
  )
  await persianSidebar.getByRole('combobox', { name: 'تقویم' }).selectOption('gregorian')
  await manualCalendarSave
  await page.reload()
  const reloadedPersianSidebar = page.getByRole('complementary')
  if (await reloadedPersianSidebar.evaluate(element => element.classList.contains('collapsed'))) {
    await page.getByRole('button', { name: 'باز و بسته کردن منو' }).click()
  }
  await expect(reloadedPersianSidebar.getByRole('combobox', { name: 'تقویم' })).toHaveValue('gregorian')

  await reloadedPersianSidebar.getByRole('combobox', { name: 'زبان' }).selectOption('en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  await expect(persianSidebar.getByRole('combobox', { name: 'Calendar' })).toHaveValue('gregorian')
})

test('week chevrons reverse in Persian without reversing navigation', async ({ page }) => {
  await openPlanner(page)
  const englishNav = page.getByRole('navigation', { name: 'Week navigation' })
  await expect(englishNav.getByRole('button', { name: 'Previous week' }).locator('svg'))
    .toHaveCSS('transform', 'none')
  await expect(englishNav.getByRole('button', { name: 'Next week' }).locator('svg'))
    .toHaveCSS('transform', 'none')

  await openSidebar(page)
  await page.getByRole('complementary').getByRole('combobox', { name: 'Language' }).selectOption('fa')
  // In RTL the sidebar is on the right; the exposed backdrop is on the left.
  if ((page.viewportSize()?.width ?? 1440) <= 1024) {
    await page.locator('.sidebar-backdrop').click({ position: { x: 20, y: 100 } })
    await expect(page.getByRole('complementary')).toHaveClass(/collapsed/)
  }
  const persianNav = page.getByRole('navigation', { name: 'پیمایش هفته' })
  const previous = persianNav.getByRole('button', { name: 'هفتهٔ قبل' })
  const next = persianNav.getByRole('button', { name: 'هفتهٔ بعد' })
  await expect(previous.locator('svg')).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)')
  await expect(next.locator('svg')).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)')

  const weekDisplay = persianNav.locator('.week-display')
  const originalWeek = await weekDisplay.innerText()
  await previous.click()
  await expect(weekDisplay).not.toHaveText(originalWeek)
  await next.click()
  await expect(weekDisplay).toHaveText(originalWeek)
})

test('navigation and dialogs remain usable at the configured viewport', async ({ page }, testInfo) => {
  await openPlanner(page)
  await expect(page.getByRole('button', { name: 'Toggle menu' })).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeInViewport()
  await openSidebar(page)
  await expect(page.getByRole('complementary').getByRole('combobox', { name: 'Theme', exact: true })).toBeInViewport()
  await closeSidebar(page)

  const weekLabel = page.getByRole('navigation', { name: 'Week navigation' }).locator('.week-display')
  const currentWeek = await weekLabel.innerText()
  await page.getByRole('button', { name: 'Next week', exact: true }).click()
  await expect(weekLabel).not.toHaveText(currentWeek)
  await page.getByRole('button', { name: 'Today', exact: true }).click()
  await expect(weekLabel).toHaveText(currentWeek)
  await expect(page.locator('.day-column.today')).toBeInViewport()

  // The day header is intentionally a pointer target, not an ARIA button.
  await page.locator('.day-column.today .day-header-text').click()
  await expect(page.getByRole('button', { name: 'Back to week', exact: true })).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Next day', exact: true })).toBeInViewport()
  await page.getByRole('button', { name: 'Add task', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Quick-add task', exact: true })).toBeFocused()
  await page.getByRole('button', { name: 'Expand to full editor', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add Task', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Task', { exact: true })).toBeInViewport()
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeInViewport()
  await testInfo.attach('task-editor-fit.png', {
    body: await page.screenshot({ path: join(tmpdir(), `phase5-task-editor-fit-${testInfo.project.name}.png`) }),
    contentType: 'image/png',
  })
  const bounds = await dialog.boundingBox()
  expect(bounds).not.toBeNull()
  if (!bounds) throw new Error('Visible task dialog has no bounding box')
  expect(bounds.x).toBeGreaterThanOrEqual(0)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: 'Back to week', exact: true }).click()
  await expect(weekLabel).toHaveText(currentWeek)

  // Check Escape independently of day view's own Escape-to-week shortcut.
  await page.locator('.day-column.today').getByRole('button', { name: 'Add task', exact: true }).click()
  await page.locator('.day-column.today').getByRole('button', { name: 'Expand to full editor', exact: true }).click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(weekLabel).toHaveText(currentWeek)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
})

test('jalali add-task dialog fits narrow mobile viewports without horizontal scroll', async ({ page }) => {
  await openPlanner(page)

  // Persian language also activates the Jalali calendar (forced locale sync).
  await openSidebar(page)
  const settingsPut = page.waitForResponse(response =>
    response.url().includes('/api/settings') && response.request().method() === 'PUT',
  )
  await page.getByRole('complementary').getByRole('combobox', { name: 'Language', exact: true }).selectOption('fa')
  await settingsPut
  await closeSidebar(page)

  // The picker must fit (no horizontal scroll) and stay fully tappable
  // at these widths; the wide case additionally verifies the 320px
  // `max-width` cap. `capped` is what this case asserts on the picker.
  const cases: Array<{ width: number; height: number; capped: boolean }> = [
    { width: 390, height: 844, capped: false },
    { width: 360, height: 740, capped: false },
    { width: 320, height: 568, capped: false },
    { width: 1440, height: 900, capped: true },
  ]

  for (const { width, height, capped } of cases) {
    await page.setViewportSize({ width, height })
    // A desktop-wide start leaves the sidebar expanded; once the viewport
    // narrows it becomes an overlay that intercepts clicks, so collapse it
    // through the backdrop whenever one is visible.
    if (await page.locator('.sidebar-backdrop').isVisible()) {
      await closeSidebar(page)
    }
    await page.locator('.day-column.today').getByRole('button', { name: 'افزودن کار', exact: true }).click()
    await page.locator('.day-column.today').getByRole('button', { name: 'باز کردن ویرایشگر کامل', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'افزودن کار', exact: true })
    await expect(dialog).toBeVisible()

    const picker = dialog.locator('.jalali-picker')
    // `toBeVisible` alone would pass for a partially clipped element, so
    // assert the picker's bounds explicitly: fully inside the viewport at
    // this width, and within the cap on wide layouts.
    const box = await picker.boundingBox()
    expect(box).not.toBeNull()
    if (!box) throw new Error('Jalali picker has no bounding box')
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    if (capped) {
      expect(box.width).toBeLessThanOrEqual(321)
    }

    // Neither the page nor the modal may develop a horizontal scrollbar:
    // the picker must fit the modal content at this width.
    const overflow = await page.evaluate(() => {
      const pageDelta = document.documentElement.scrollWidth - document.documentElement.clientWidth
      const modal = document.querySelector('.modal') as HTMLElement | null
      const modalDelta = modal ? modal.scrollWidth - modal.clientWidth : 0
      return Math.max(pageDelta, modalDelta)
    })
    expect(overflow).toBeLessThanOrEqual(1)

    // Tappability: a day cell in the view month is clickable, and the
    // selection moves to it (`aria-selected` mirrors the focused cell).
    const dayCell = picker.getByRole('gridcell', { name: /اردیبهشت 14, 1405/ })
    await dayCell.click()
    await expect(dayCell).toHaveAttribute('aria-selected', 'true')

    await page.getByRole('button', { name: 'انصراف', exact: true }).click()
    await expect(dialog).toBeHidden()
  }
})

test('inline quick-add creates tasks without modal and clicking card opens inspector', async ({ page }) => {
  await openPlanner(page)

  // 1. Inline quick-add is hidden by default, opens on "+" click, and creates task on Enter without modal
  const todayCol = page.locator('.day-column.today')
  const quickInput = todayCol.getByRole('textbox', { name: 'Quick-add task', exact: true })
  await expect(quickInput).toHaveCount(0)
  await todayCol.getByRole('button', { name: 'Add task', exact: true }).click()
  await expect(quickInput).toBeFocused()
  await quickInput.fill('Buy coffee')
  const [created] = await Promise.all([
    page.waitForResponse(res => res.url().includes('/api/tasks') && res.request().method() === 'POST'),
    quickInput.press('Enter'),
  ])
  expect(created.ok()).toBe(true)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const card = page.locator('.task-card').filter({ has: page.getByText('Buy coffee', { exact: true }) })
  await expect(card).toBeVisible()

  // 2. Clicking the task card body opens Edit Task inspector modal
  await card.locator('.task-content').click()
  const editDialog = page.getByRole('dialog', { name: 'Edit Task', exact: true })
  await expect(editDialog).toBeVisible()
  await expect(editDialog.getByLabel('Task', { exact: true })).toHaveValue('Buy coffee')
  await editDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(editDialog).toBeHidden()

  // 3. Pressing Escape in Day View quick-add closes inline input without exiting Day View
  await todayCol.locator('.day-header-text').click()
  await expect(page.getByRole('button', { name: 'Back to week', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add task', exact: true }).click()
  const dayInput = page.getByRole('textbox', { name: 'Quick-add task', exact: true })
  await dayInput.fill('Draft to cancel')
  await dayInput.press('Escape')
  await expect(dayInput).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Back to week', exact: true })).toBeVisible()
})

test('remembers the last chosen quick-add project across columns in All Projects mode', async ({ page }) => {
  await openPlanner(page)
  await openSidebar(page)
  await page.getByRole('button', { name: 'Add Project', exact: true }).click()
  const projectDialog = page.getByRole('dialog', { name: 'Add Project' })
  await projectDialog.getByLabel('Name', { exact: true }).fill('Errands')
  await projectDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(projectDialog).toBeHidden()
  await closeSidebar(page)

  // Choose the new project in today's quick-add and submit a task
  const todayCol = page.locator('.day-column.today')
  await todayCol.locator('.add-task-btn').click()
  const todaySelect = todayCol.getByRole('combobox', { name: 'Quick-add project', exact: true })
  await todaySelect.selectOption({ label: 'Errands' })
  const todayInput = todayCol.getByRole('textbox', { name: 'Quick-add task', exact: true })
  await todayInput.fill('Buy milk')
  const [firstCreated] = await Promise.all([
    page.waitForResponse(res => res.url().includes('/api/tasks') && res.request().method() === 'POST'),
    todayInput.press('Enter'),
  ])
  expect(firstCreated.ok()).toBe(true)
  const firstCard = page.locator('.task-card').filter({ has: page.getByText('Buy milk', { exact: true }) })
  await expect(firstCard.getByText('Errands', { exact: true })).toBeVisible()
  await todayInput.press('Escape')

  // Opening quick-add on another day column remembers 'Errands' and uses it on submission
  const otherCol = page.locator('.day-column:not(.today)').first()
  await otherCol.locator('.add-task-btn').click()
  const otherSelect = otherCol.getByRole('combobox', { name: 'Quick-add project', exact: true })
  await expect(otherSelect.locator('option:checked')).toHaveText('Errands')
  const otherInput = otherCol.getByRole('textbox', { name: 'Quick-add task', exact: true })
  await otherInput.fill('Call dentist')
  const [secondCreated] = await Promise.all([
    page.waitForResponse(res => res.url().includes('/api/tasks') && res.request().method() === 'POST'),
    otherInput.press('Enter'),
  ])
  expect(secondCreated.ok()).toBe(true)
  const secondCard = page.locator('.task-card').filter({ has: page.getByText('Call dentist', { exact: true }) })
  await expect(secondCard.getByText('Errands', { exact: true })).toBeVisible()
})
