import type { Page } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, password } from './test/e2e'
import type { Task, TaskRangeResponse } from './types'

async function range(page: Page, start: string, end: string): Promise<Task[]> {
  const response = await page.request.get(`/api/tasks?start=${start}&end=${end}`)
  expect(response.ok()).toBe(true)
  return (await response.json() as TaskRangeResponse).tasks
}

for (const language of ['en', 'fa'] as const) {
  test(`${language}: keyboard-saved rule changes preserve anchor, progress and deleted dates after reload`, async ({ page }, testInfo) => {
    if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
    await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'))
    expect((await page.request.post('/api/auth/setup', { data: { password } })).status()).toBe(201)
    expect((await page.request.put('/api/settings', { data: { weekStart: 1, calendar: language === 'fa' ? 'jalali' : 'gregorian' } })).ok()).toBe(true)
    await page.addInitScript(value => localStorage.setItem('planner.language', value), language)
    const sourceResponse = await page.request.post('/api/tasks', {
      data: { title: 'Rule routine', date: '2026-05-11', description: 'Original template', notes: 'Source progress', projectId: 'default', status: 'active' },
    })
    expect(sourceResponse.status()).toBe(201)
    const source = await sourceResponse.json() as Task
    expect((await page.request.post(`/api/tasks/${source.id}/recurrence`, {
      data: { rule: { kind: 'daily' }, localEnableDate: '2026-05-11' },
    })).ok()).toBe(true)
    const original = await range(page, '2026-05-11', '2026-05-17')
    const anchor = original.find(task => task.date === '2026-05-13')
    const retained = original.find(task => task.date === '2026-05-15')
    expect(anchor).toBeDefined()
    expect(retained).toBeDefined()
    expect((await page.request.put(`/api/tasks/${retained!.id}/recurrence`, {
      data: { scope: 'occurrence', changes: { title: 'Individual override', status: 'completed', notes: 'Independent progress' } },
    })).ok()).toBe(true)
    const future = await range(page, '2026-05-18', '2026-05-24')
    const deleted = future.find(task => task.date === '2026-05-22')
    expect(deleted).toBeDefined()
    expect((await page.request.put(`/api/tasks/${deleted!.id}/recurrence`, {
      data: { scope: 'occurrence', changes: { status: 'cancelled' } },
    })).ok()).toBe(true)
    const text = language === 'en'
      ? { edit: 'Edit', save: 'Save', delete: 'Delete', confirm: 'Confirm Delete', futureDelete: 'Also delete all future occurrences', next: 'Next week', previous: 'Previous week' }
      : { edit: 'ویرایش', save: 'ذخیره', delete: 'حذف', confirm: 'تأیید حذف', futureDelete: 'همهٔ رخدادهای آینده نیز حذف شوند', next: 'هفتهٔ بعد', previous: 'هفتهٔ قبل' }
    await page.goto('/')
    await expect(page.locator('.day-column.today').getByRole('button', { name: `${text.edit}: Rule routine`, exact: true })).toBeVisible()
    await page.getByRole('button', { name: text.next, exact: true }).click()
    await page.locator('.day-column').nth(4).locator('.day-header-text').click()
    await page.locator('.cancelled-tray-toggle').click()
    await page.getByRole('button', { name: `${text.delete}: Rule routine`, exact: true }).click()
    const confirmation = page.getByRole('dialog', { name: text.confirm, exact: true })
    await expect(confirmation.getByRole('checkbox', { name: text.futureDelete, exact: true })).not.toBeChecked()
    await confirmation.getByRole('button', { name: text.delete, exact: true }).click()
    await expect(confirmation).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: text.previous, exact: true }).click()
    await page.locator('.day-column.today').getByRole('button', { name: `${text.edit}: Rule routine`, exact: true }).click()
    let editor = page.getByRole('dialog')
    await expect(editor.locator('#task-repeat')).toBeDisabled()
    await editor.locator('#task-scope').selectOption('future')
    await editor.locator('#task-repeat').selectOption('weekly')
    await editor.locator('#task-repeat-weekday').selectOption('5')
    await editor.locator('#task-title').fill('Friday rule routine')
    const save = editor.getByRole('button', { name: text.save, exact: true })
    await save.focus()
    await expect(save).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
    expect(await editor.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    await testInfo.attach(`rule-editor-actions-${language}-${testInfo.project.name}.png`, {
      body: await page.screenshot({ path: join(tmpdir(), `phase5-rule-editor-actions-${language}-${testInfo.project.name}.png`) }), contentType: 'image/png',
    })
    await save.press('Enter')
    await expect(editor).toHaveCount(0)
    const changed = await range(page, '2026-05-11', '2026-05-17')
    expect(changed.map(task => task.date)).toEqual(['2026-05-11', '2026-05-12', '2026-05-13', '2026-05-15'])
    expect(changed.filter(task => task.date < anchor!.date)).toEqual(original.filter(task => task.date < anchor!.date))
    expect(changed.find(task => task.id === anchor!.id)).toMatchObject({ date: '2026-05-13', title: 'Friday rule routine', notes: '', status: 'active', sortOrder: anchor!.sortOrder })
    expect(changed.find(task => task.id === retained!.id)).toMatchObject({ date: '2026-05-15', title: 'Friday rule routine', notes: 'Independent progress', status: 'completed', sortOrder: retained!.sortOrder })
    expect(await range(page, '2026-05-18', '2026-05-24')).toHaveLength(0)

    await page.reload()
    await page.locator('.day-column.today').getByRole('button', { name: `${text.edit}: Friday rule routine`, exact: true }).click()
    editor = page.getByRole('dialog')
    await editor.locator('#task-scope').selectOption('future')
    await expect(editor.locator('#task-repeat')).toHaveValue('weekly')
    await expect(editor.locator('#task-repeat-weekday')).toHaveValue('5')
    await editor.locator('#task-repeat').selectOption('daily')
    await editor.getByRole('button', { name: text.save, exact: true }).focus()
    await editor.getByRole('button', { name: text.save, exact: true }).press('Enter')
    await expect(editor).toHaveCount(0)
    await page.reload()
    const resumed = await range(page, '2026-05-18', '2026-05-24')
    expect(resumed.map(task => task.date)).toEqual(['2026-05-18', '2026-05-19', '2026-05-20', '2026-05-21', '2026-05-23', '2026-05-24'])
    expect(resumed.every(task => task.title === 'Friday rule routine' && task.status === 'active' && task.notes === '')).toBe(true)
    expect(resumed.some(task => task.id === deleted!.id)).toBe(false)
    expect(new Set(resumed.map(task => task.id)).size).toBe(6)
    expect((await range(page, '2026-05-18', '2026-05-24')).map(task => task.id)).toEqual(resumed.map(task => task.id))
    const persisted = await range(page, '2026-05-11', '2026-05-17')
    expect(persisted.find(task => task.id === retained!.id)).toMatchObject({ title: 'Friday rule routine', notes: 'Independent progress', status: 'completed', sortOrder: retained!.sortOrder })
    expect(persisted.filter(task => task.date < anchor!.date)).toEqual(original.filter(task => task.date < anchor!.date))
  })
}
