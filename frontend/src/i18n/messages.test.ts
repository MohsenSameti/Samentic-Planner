import { describe, expect, it } from 'vitest'
import { formatDeleteTaskConfirm } from './messages'

describe('formatDeleteTaskConfirm', () => {
  it('names the task and warns that deletion cannot be undone in English', () => {
    expect(formatDeleteTaskConfirm('en', 'Write report'))
      .toBe('Delete "Write report"? This task cannot be recovered.')
  })

  it('provides the same confirmation in Persian', () => {
    expect(formatDeleteTaskConfirm('fa', 'نوشتن گزارش'))
      .toBe('کار «نوشتن گزارش» حذف شود؟ این کار قابل بازیابی نیست.')
  })
})
