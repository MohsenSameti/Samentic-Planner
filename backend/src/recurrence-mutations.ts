import type { RecurrenceRule, Task, TaskCounts } from './types.js';

export type RecurrenceTaskChanges = Partial<Pick<Task,
  'title' | 'description' | 'projectId' | 'status' | 'notes' | 'sortOrder'
>>;

export type EditRecurrence =
  | { scope: 'occurrence'; changes: RecurrenceTaskChanges }
  | { scope: 'future'; changes: RecurrenceTaskChanges; rule?: RecurrenceRule };

export interface DeleteRecurrence {
  scope: 'occurrence' | 'future';
}

/** Invalidate every cached range overlapping this inclusive scheduled-date span.
 * Omitted through means all dates from the boundary onward, including unloaded weeks.
 */
export interface RecurrenceInvalidation {
  seriesId: string;
  from: string;
  through?: string;
}

export interface RecurrenceMutationResponse {
  task: Task | null;
  invalidation: RecurrenceInvalidation;
  taskCounts: TaskCounts;
}

/** Conversion preserves the existing task-shaped response for older callers. */
export interface EnableRecurrenceResponse extends Task {
  invalidation: RecurrenceInvalidation;
  taskCounts: TaskCounts;
}

export class RecurringTaskDateError extends Error {
  constructor() {
    super('Recurring occurrences cannot change date');
    this.name = 'RecurringTaskDateError';
  }
}
