import type { RecurrenceRule } from './types.js';

/** UTC is arithmetic only: persisted dates never use host-local time. */
export function recurrenceMatchesDate(rule: RecurrenceRule, date: string): boolean {
  const instant = new Date(`${date}T00:00:00.000Z`);
  const weekday = instant.getUTCDay();
  switch (rule.kind) {
    case 'daily': return true;
    case 'weekdays': return weekday >= 1 && weekday <= 5;
    case 'weekly': return weekday === rule.weekday;
    case 'monthly': {
      const monthEnd = new Date(instant);
      monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
      return instant.getUTCDate() === Math.min(rule.day, monthEnd.getUTCDate());
    }
  }
}

export function nextIsoDate(date: string): string {
  const instant = new Date(`${date}T00:00:00.000Z`);
  instant.setUTCDate(instant.getUTCDate() + 1);
  return instant.toISOString().slice(0, 10);
}
