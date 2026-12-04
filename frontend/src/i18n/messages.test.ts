import { describe, expect, it } from 'vitest'
import { formatDeleteTaskConfirm, translate } from './messages'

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

describe('priority messages', () => {
  it('provides English and Persian menu, result, and failure messages', () => {
    const messages = ['Move up', 'Move down', 'Moved up', 'Moved down', 'Could not change priority. Try again.', 'Drop before', 'Drop at end of active tasks', 'Priority saved'] as const
    for (const message of messages) {
      expect(translate('en', message)).toBe(message)
      expect(translate('fa', message)).not.toBe(message)
      expect(translate('fa', message)).toMatch(/[\u0600-\u06ff]/)
    }
  })
})
