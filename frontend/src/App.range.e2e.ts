import type { Page, Request, Route } from '@playwright/test'
import { test, expect, password, openSidebar, closeSidebar } from './test/e2e'
import type { Bootstrap, Task, TaskRangeResponse } from './types'

const currentRange = { start: '2026-05-11', end: '2026-05-17' }
const nextRange = { start: '2026-05-18', end: '2026-05-24' }
const latestRange = { start: '2026-05-25', end: '2026-05-31' }
const retryRange = { start: '2026-06-01', end: '2026-06-07' }

const locales = [
  {
    language: 'en', direction: 'ltr', loading: 'Loading tasks…', error: 'Could not load tasks for this week.',
    retry: 'Retry', menu: 'Toggle menu', today: 'Today', previousWeek: 'Previous week', nextWeek: 'Next week',
    weekNavigation: 'Week navigation', previousDay: 'Previous day', nextDay: 'Next day', back: 'Back to week',
    addProject: 'Add Project', date: 'Pick a date', staleOutcome: 'success',
  },
  {
    language: 'fa', direction: 'rtl', loading: 'در حال بارگذاری کارها…', error: 'بارگذاری کارهای این هفته انجام نشد.',
    retry: 'تلاش دوباره', menu: 'باز و بسته کردن منو', today: 'امروز', previousWeek: 'هفتهٔ قبل', nextWeek: 'هفتهٔ بعد',
    weekNavigation: 'پیمایش هفته', previousDay: 'روز قبل', nextDay: 'روز بعد', back: 'بازگشت به هفته',
    addProject: 'افزودن پروژه', date: 'انتخاب تاریخ', staleOutcome: 'failure',
  },
] as const

type Locale = typeof locales[number]

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

async function preparePlanner(page: Page, locale: Locale = locales[0]): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'))
  expect((await page.request.post('/api/auth/setup', { data: { password } })).status()).toBe(201)
  expect((await page.request.put('/api/settings', {
    data: { weekStart: 1, calendar: locale.language === 'fa' ? 'jalali' : 'gregorian' },
  })).ok()).toBe(true)
  await page.addInitScript(language => localStorage.setItem('planner.language', language), locale.language)
}

async function seedTask(page: Page, title: string, date: string, status: Task['status'] = 'active', projectId = 'default'): Promise<Task> {
  const response = await page.request.post('/api/tasks', {
    data: { title, date, projectId, status, description: '', notes: '' },
  })
  expect(response.status()).toBe(201)
  return await response.json() as Task
}

async function seedNavigation(page: Page): Promise<void> {
  await seedTask(page, 'Current range task', '2026-05-13')
  await seedTask(page, 'Obsolete range task', nextRange.start)
  await seedTask(page, 'Latest range task', latestRange.start)
  await seedTask(page, 'Retry range task', retryRange.start)
  await seedTask(page, 'Never loaded task', '2030-01-01')
}

function observeTaskReads(page: Page): URL[] {
  const reads: URL[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && (url.pathname === '/api/tasks' || url.pathname === '/api/state')) reads.push(url)
  })
  return reads
}

function expectBoundedReads(reads: URL[]): void {
  expect(reads.length).toBeGreaterThan(0)
  for (const url of reads) {
    expect(url.pathname).toBe('/api/tasks')
    expect([...url.searchParams.keys()].sort()).toEqual(['end', 'start'])
    const start = url.searchParams.get('start')
    const end = url.searchParams.get('end')
    expect(start).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(end).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(Date.parse(end ?? '') - Date.parse(start ?? '')).toBe(6 * 86_400_000)
  }
}

function rangeResponse(page: Page, range: { start: string; end: string }) {
  return page.waitForResponse(response => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname === '/api/tasks'
      && url.searchParams.get('start') === range.start && url.searchParams.get('end') === range.end
  })
}

async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
}

async function expectShell(page: Page, locale: Locale, mode: 'week' | 'day'): Promise<void> {
  await expect(page.getByRole('button', { name: locale.menu, exact: true })).toBeInViewport()
  await expect(page.getByRole('button', { name: locale.today, exact: true })).toBeInViewport()
  const controls = mode === 'week' ? [locale.previousWeek, locale.nextWeek] : [locale.previousDay, locale.nextDay, locale.back]
  for (const name of controls) {
    await expect(page.getByRole('button', { name, exact: true })).toBeEnabled()
    await expect(page.getByRole('button', { name, exact: true })).toBeInViewport()
  }
  const sidebar = page.getByRole('complementary')
  if (await sidebar.evaluate(element => element.classList.contains('collapsed'))) {
    await page.getByRole('button', { name: locale.menu, exact: true }).click()
  }
  await expect(sidebar.getByRole('button', { name: locale.addProject, exact: true })).toBeInViewport()
  await closeSidebar(page)
  await expectNoOverflow(page)
}

async function expectUnavailableBoard(page: Page): Promise<void> {
  await expect(page.locator('.task-card')).toHaveCount(0)
  await expect(page.locator('.week-summary, .day-view-summary, .week-notes, .day-view-body')).toHaveCount(0)
}

test('bounded bootstrap, cached week/day/Today, and committed Gregorian/Jalali navigation', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
  await preparePlanner(page)
  await seedNavigation(page)
  const reads = observeTaskReads(page)
  const bootstrapResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/bootstrap')
  const initialResponse = rangeResponse(page, currentRange)
  await page.goto('/')
  const bootstrap = await (await bootstrapResponse).json() as Bootstrap
  expect(bootstrap).not.toHaveProperty('tasks')
  const initial = await (await initialResponse).json() as TaskRangeResponse
  expect(initial).toMatchObject({ ...currentRange })
  expect(initial.tasks.map(task => task.title)).toEqual(['Current range task'])
  await expect(page.getByText('Current range task', { exact: true })).toBeVisible()
  expect(reads.map(url => url.search)).toEqual(['?start=2026-05-11&end=2026-05-17'])

  const next = rangeResponse(page, nextRange)
  await page.getByRole('button', { name: 'Next week', exact: true }).click()
  expect((await next).ok()).toBe(true)
  await expect(page.getByText('Obsolete range task', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Previous week', exact: true }).click()
  await expect(page.getByText('Current range task', { exact: true })).toBeVisible()
  await page.locator('.day-column.today .day-header-text').click()
  await expect(page.locator('.day-view-summary')).toBeVisible()
  await page.getByRole('button', { name: 'Next day', exact: true }).click()
  await page.getByRole('button', { name: 'Previous day', exact: true }).click()
  await page.getByRole('button', { name: 'Today', exact: true }).click()
  await expect(page.getByText('Current range task', { exact: true })).toBeVisible()
  expect(reads).toHaveLength(2)

  await page.getByRole('button', { name: /Pick a date:/ }).click()
  const dateInput = page.getByRole('dialog', { name: 'Pick a date', exact: true }).getByLabel('Pick a date', { exact: true })
  // An uncommitted input event must not load a range.
  await dateInput.evaluate((element: HTMLInputElement) => {
    element.value = '2026-07-15'
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(reads).toHaveLength(2)
  const july = rangeResponse(page, { start: '2026-07-13', end: '2026-07-19' })
  await dateInput.dispatchEvent('change')
  expect((await july).ok()).toBe(true)
  await expect(page.getByRole('button', { name: /Pick a date:/ })).toContainText('Jul 15')
  await expect(page.locator('.day-view-summary')).toBeVisible()
  expect(reads).toHaveLength(3)

  await openSidebar(page)
  const savedCalendar = page.waitForResponse(response => new URL(response.url()).pathname === '/api/settings' && response.request().method() === 'PUT')
  await page.getByRole('complementary').getByRole('combobox', { name: 'Calendar', exact: true }).selectOption('jalali')
  expect((await savedCalendar).ok()).toBe(true)
  await closeSidebar(page)
  await page.getByRole('button', { name: /Pick a date:/ }).click()
  const picker = page.getByRole('dialog', { name: 'Pick a date', exact: true })
  await picker.getByRole('button', { name: 'Next month', exact: true }).click()
  await picker.getByRole('button', { name: 'Previous month', exact: true }).click()
  expect(reads).toHaveLength(3)
  const cell = picker.getByRole('gridcell', { name: /\(2026-07-15\)$/ })
  await cell.focus()
  // PageDown browses to the next Jalali month; Enter alone commits it.
  await cell.press('PageDown')
  expect(reads).toHaveLength(3)
  const focusedDate = await picker.locator('[role="gridcell"]:focus').getAttribute('aria-label')
  expect(focusedDate).toContain('2026-08-15')
  const august = rangeResponse(page, { start: '2026-08-10', end: '2026-08-16' })
  await page.keyboard.press('Enter')
  expect((await august).ok()).toBe(true)
  await expect(picker).toBeHidden()
  await expect(page.getByRole('button', { name: /Pick a date:/ })).toHaveAttribute('aria-label', /1405-05-24/)
  await page.getByRole('button', { name: 'Back to week', exact: true }).click()
  await expect(page.locator('.week-grid')).toBeVisible()
  expect(reads).toHaveLength(4)

  // Today must also fetch when the local date has advanced beyond all cached weeks.
  await page.clock.setFixedTime(new Date('2026-09-02T12:00:00Z'))
  const september = rangeResponse(page, { start: '2026-08-31', end: '2026-09-06' })
  await page.getByRole('button', { name: 'Today', exact: true }).click()
  expect((await september).ok()).toBe(true)
  await expect(page.locator('.day-column.today')).toBeInViewport()
  expect(reads).toHaveLength(5)
  expectBoundedReads(reads)
  await expectNoOverflow(page)
})

for (const locale of locales) {
  test(`${locale.language}: selected-project banner keeps its flex row and narrow-screen wrapping`, async ({ page }, testInfo) => {
    if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
    await preparePlanner(page, locale)
    await seedTask(page, 'Filtered project task', '2026-05-13')
    await page.goto('/')
    await expect(page.getByText('Filtered project task', { exact: true })).toBeVisible()
    const sidebar = page.getByRole('complementary')
    if (await sidebar.evaluate(element => element.classList.contains('collapsed'))) {
      await page.getByRole('button', { name: locale.menu, exact: true }).click()
    }
    await sidebar.getByRole('button', { name: /^General/ }).click()
    await closeSidebar(page)
    const banner = page.locator('.project-filter-indicator')
    const content = banner.locator('.filter-indicator-content')
    const clear = banner.getByRole('button', { name: locale.language === 'en' ? 'Clear filter' : 'پاک‌کردن فیلتر', exact: true })
    await expect(banner).toContainText('General')
    await expect(banner).toHaveCSS('display', 'flex')
    await expect(banner).toHaveCSS('align-items', 'center')
    await expect(banner).toHaveCSS('justify-content', 'space-between')
    await expect(banner).toHaveCSS('flex-wrap', (page.viewportSize()?.width ?? 1440) <= 768 ? 'wrap' : 'nowrap')
    const textBox = await content.boundingBox()
    const buttonBox = await clear.boundingBox()
    if (!textBox || !buttonBox) throw new Error('Filter banner controls must have visible bounds')
    expect(Math.abs(textBox.y + textBox.height / 2 - buttonBox.y - buttonBox.height / 2)).toBeLessThanOrEqual(1)
    if (locale.direction === 'ltr') expect(buttonBox.x).toBeGreaterThanOrEqual(textBox.x + textBox.width)
    else expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(textBox.x)
    await expectNoOverflow(page)
    await testInfo.attach('project-filter-banner.png', { body: await page.screenshot(), contentType: 'image/png' })
    await clear.click()
    await expect(banner).toHaveCount(0)
    await expect(page.getByText('Filtered project task', { exact: true })).toBeVisible()
  })

  test(`${locale.language}: pending week, latest navigation, failed range and keyboard Retry preserve the shell`, async ({ page }, testInfo) => {
    if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
    await preparePlanner(page, locale)
    await seedNavigation(page)
    const reads = observeTaskReads(page)
    await page.goto('/')
    await expect(page.getByText('Current range task', { exact: true })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('dir', locale.direction)
    await expect(page.locator('.week-summary')).toBeVisible()
    const gate = deferred()
    const held = deferred()
    const finished = deferred()
    let failRetry = true
    const routeHandler = async (route: Route, request: Request): Promise<void> => {
      const start = new URL(request.url()).searchParams.get('start')
      if (start === nextRange.start) {
        // Always read the isolated real endpoint, even for the obsolete response.
        const response = await route.fetch()
        expect(response.ok()).toBe(true)
        const result = await response.json() as TaskRangeResponse
        expect(result.tasks.map(task => task.title)).toEqual(['Obsolete range task'])
        held.resolve()
        await gate.promise
        if (locale.staleOutcome === 'failure') {
          await route.fulfill({ status: 503, json: { error: 'Obsolete controlled failure' } })
        } else {
          await route.fulfill({ response })
        }
        finished.resolve()
      } else if (start === retryRange.start && failRetry) {
        await route.fulfill({ status: 503, json: { error: 'Controlled range outage' } })
      } else {
        await route.continue()
      }
    }
    await page.route('**/api/tasks?*', routeHandler)
    try {
      await page.getByRole('button', { name: locale.nextWeek, exact: true }).click()
      await held.promise
      const pendingHeading = await page.locator('.week-display').innerText()
      const loading = page.getByRole('status').filter({ hasText: locale.loading })
      await expect(loading).toHaveAttribute('aria-live', 'polite')
      await expect(loading).toHaveAttribute('aria-busy', 'true')
      await expect(loading).toBeInViewport()
      await expectUnavailableBoard(page)
      await expectShell(page, locale, 'week')
      await testInfo.attach('week-pending.png', { body: await page.screenshot(), contentType: 'image/png' })
      const latest = rangeResponse(page, latestRange)
      const obsoleteCancelled = page.waitForEvent('requestfailed', {
        predicate: request => new URL(request.url()).pathname === '/api/tasks'
          && new URL(request.url()).searchParams.get('start') === nextRange.start,
      })
      await page.getByRole('button', { name: locale.nextWeek, exact: true }).click()
      expect((await latest).ok()).toBe(true)
      expect((await obsoleteCancelled).failure()).not.toBeNull()
      await expect(page.locator('.week-display')).not.toHaveText(pendingHeading)
      await expect(page.getByText('Latest range task', { exact: true })).toBeVisible()
      const latestHeading = await page.locator('.week-display').innerText()
      gate.resolve()
      await finished.promise
      await expect(page.locator('.week-display')).toHaveText(latestHeading)
      await expect(page.getByText('Latest range task', { exact: true })).toBeVisible()
      await expect(page.getByText('Obsolete range task', { exact: true })).toHaveCount(0)
      await expect(page.getByRole('alert')).toHaveCount(0)

      await page.getByRole('button', { name: locale.nextWeek, exact: true }).click()
      await expect(page.getByRole('alert')).toContainText(locale.error)
      await expectUnavailableBoard(page)
      await expectShell(page, locale, 'week')
      await testInfo.attach('week-error.png', { body: await page.screenshot(), contentType: 'image/png' })
      const failedHeading = await page.locator('.week-display').innerText()
      const attempts = reads.length
      failRetry = false
      const retried = rangeResponse(page, retryRange)
      const retryButton = page.getByRole('button', { name: locale.retry, exact: true })
      await retryButton.focus()
      await expect(retryButton).toBeFocused()
      await page.keyboard.press('Enter')
      expect((await retried).ok()).toBe(true)
      await expect(page.getByText('Retry range task', { exact: true })).toBeVisible()
      await expect(page.locator('.week-display')).toHaveText(failedHeading)
      expect(reads.slice(attempts).map(url => url.search)).toEqual(['?start=2026-06-01&end=2026-06-07'])
      await expect(page.getByRole('alert')).toHaveCount(0)
      expectBoundedReads(reads)
      await expectNoOverflow(page)
    } finally {
      gate.resolve()
      await page.unroute('**/api/tasks?*', routeHandler)
    }
  })

  test(`${locale.language}: day boundary loading and failure keep day controls, picker, Today and back-to-week usable`, async ({ page }, testInfo) => {
    if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
    await preparePlanner(page, locale)
    await seedNavigation(page)
    const reads = observeTaskReads(page)
    await page.goto('/')
    await expect(page.getByText('Current range task', { exact: true })).toBeVisible()
    // Reach Sunday in the cached Monday-start week; only crossing Monday loads.
    await page.locator('.day-column.today .day-header-text').click()
    for (let step = 0; step < 4; step++) await page.getByRole('button', { name: locale.nextDay, exact: true }).click()
    expect(reads).toHaveLength(1)
    const gate = deferred()
    const held = deferred()
    let fail = true
    const handler = async (route: Route): Promise<void> => {
      if (new URL(route.request().url()).searchParams.get('start') !== nextRange.start) return route.continue()
      if (fail) {
        held.resolve()
        await gate.promise
        await route.fulfill({ status: 503, json: { error: 'Controlled day outage' } })
      } else {
        await route.continue()
      }
    }
    await page.route('**/api/tasks?*', handler)
    try {
      await page.getByRole('button', { name: locale.nextDay, exact: true }).click()
      await held.promise
      const date = page.getByRole('button', { name: new RegExp(`${locale.date}:`) })
      const selectedHeading = await date.getAttribute('aria-label')
      await expect(page.getByRole('status').filter({ hasText: locale.loading })).toBeInViewport()
      await expectUnavailableBoard(page)
      await expectShell(page, locale, 'day')
      await testInfo.attach('day-pending.png', { body: await page.screenshot(), contentType: 'image/png' })
      await date.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog', { name: locale.date, exact: true })).toBeInViewport()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog', { name: locale.date, exact: true })).toBeHidden()
      await expect(page.getByRole('button', { name: locale.back, exact: true })).toBeVisible()
      gate.resolve()
      await expect(page.getByRole('alert')).toContainText(locale.error)
      await expect(date).toHaveAttribute('aria-label', selectedHeading ?? '')
      await expectUnavailableBoard(page)
      await expectShell(page, locale, 'day')
      await testInfo.attach('day-error.png', { body: await page.screenshot(), contentType: 'image/png' })
      fail = false
      const retried = rangeResponse(page, nextRange)
      await page.getByRole('button', { name: locale.retry, exact: true }).click()
      expect((await retried).ok()).toBe(true)
      await expect(page.getByText('Obsolete range task', { exact: true })).toBeVisible()
      await expect(page.locator('.day-view-summary')).toBeVisible()
      await expect(date).toHaveAttribute('aria-label', selectedHeading ?? '')
      const count = reads.length
      await page.getByRole('button', { name: locale.previousDay, exact: true }).click()
      await expect(page.getByText('Obsolete range task', { exact: true })).toHaveCount(0)
      await page.getByRole('button', { name: locale.today, exact: true }).click()
      await expect(page.getByText('Current range task', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: locale.back, exact: true }).click()
      await expect(page.getByRole('navigation', { name: locale.weekNavigation, exact: true })).toBeVisible()
      expect(reads).toHaveLength(count)
      expectBoundedReads(reads)
      await expectNoOverflow(page)
    } finally {
      gate.resolve()
      await page.unroute('**/api/tasks?*', handler)
    }
  })
}

test('global non-cancelled badges and all-status project deletion include never-loaded ranges', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
  await preparePlanner(page)
  await seedTask(page, 'Loaded project task', '2026-05-13')
  await seedTask(page, 'Unloaded active task', '2030-01-01')
  await seedTask(page, 'Unloaded completed task', '2030-01-02', 'completed')
  await seedTask(page, 'Unloaded skipped task', '2030-01-03', 'skipped')
  await seedTask(page, 'Unloaded cancelled task', '2030-01-04', 'cancelled')
  await seedTask(page, 'Unassigned future task', '2030-01-05', 'active', '')
  const reads = observeTaskReads(page)
  await page.goto('/')
  await expect(page.getByText('Loaded project task', { exact: true })).toBeVisible()
  await openSidebar(page)
  const sidebar = page.getByRole('complementary')
  await expect(sidebar.getByRole('button', { name: /^All Tasks/ }).locator('.project-count')).toHaveText('5')
  await expect(sidebar.getByRole('button', { name: /^General/ }).locator('.project-count')).toHaveText('4')
  expect(reads).toHaveLength(1)
  await sidebar.getByRole('button', { name: 'Edit General', exact: true }).click()
  await page.getByRole('dialog', { name: 'Edit Project', exact: true }).getByRole('button', { name: 'Delete', exact: true }).click()
  const confirmation = page.getByRole('dialog')
  await expect(confirmation).toContainText('5 tasks will be moved to no project.')
  const deleted = page.waitForResponse(response => new URL(response.url()).pathname === '/api/projects/default' && response.request().method() === 'DELETE')
  await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
  expect((await deleted).ok()).toBe(true)
  await expect(confirmation).toBeHidden()
  await expect(sidebar.getByRole('button', { name: /^General/ })).toHaveCount(0)
  await expect(sidebar.getByRole('button', { name: /^All Tasks/ }).locator('.project-count')).toHaveText('5')
  await closeSidebar(page)
  await expect(page.getByText('Loaded project task', { exact: true })).toBeVisible()
  const card = page.locator('.task-card').filter({ hasText: 'Loaded project task' })
  await expect(card).not.toContainText('General')
  const future = await page.request.get('/api/tasks?start=2030-01-01&end=2030-01-07')
  expect(future.ok()).toBe(true)
  const result = await future.json() as TaskRangeResponse
  expect(result.tasks).toHaveLength(5)
  expect(result.tasks.every(task => task.projectId === '')).toBe(true)
  expect(result.tasks.map(task => task.status).sort()).toEqual(['active', 'active', 'cancelled', 'completed', 'skipped'])
  // The independent API verification above does not add browser task reads.
  expect(reads).toHaveLength(1)
  expectBoundedReads(reads)
  await expectNoOverflow(page)
})
