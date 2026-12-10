export interface Project {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  updatedAt: number;
}

export interface Task {
  recurrence?: RecurrenceOccurrence;
  id: string;
  projectId: string;
  title: string;
  description: string;
  date: string;
  status: 'active' | 'completed' | 'skipped' | 'cancelled';
  notes: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface Property {
  id: string;
  name: string;
  unit: string;
  createdAt: number;
  updatedAt: number;
}

export interface PropertyValue {
  id: string;
  propertyId: string;
  date: string;
  value: number;
}

export interface DayNote {
  date: string;
  note: string;
}

export interface WeekNote {
  weekStart: string;
  note: string;
}

/**
 * Numeric day-of-week matching `Date#getDay()`: 0 = Sunday, ..., 6 =
 * Saturday. Stored as a number (not a string) so the value sorts
 * numerically and the type system keeps callers honest about the
 * valid range.
 */
export type WeekStartDay = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Which calendar the UI renders. Storage is always Gregorian ISO
 * (`YYYY-MM-DD`); the choice only affects display on the frontend.
 * Mirrored on the server so the `Settings` round-trip is symmetric.
 */
export type Calendar = 'gregorian' | 'jalali';

/**
 * User-facing settings. Kept as a single object so new fields can be
 * added without churning the route surface — callers always PUT the
 * whole `Settings` (or a partial via a future PATCH if needed).
 */
export interface Settings {
  /** Which day the week starts on. Default: Saturday (6). */
  weekStart: WeekStartDay;
  /** Which calendar the UI should render. Default: 'gregorian'. */
  calendar: Calendar;
}

export interface TaskDateRange {
  start: string;
  end: string;
}

export interface TaskRangeResponse extends TaskDateRange {
  /** Authoritative counts after this read materializes occurrences. */
  taskCounts?: TaskCounts;
  tasks: Task[];
}

export interface TaskCounts {
  projectTaskCounts: Record<string, number>;
  totalTaskCount: number;
  /** Sidebar compatibility: active, completed and skipped; cancelled excluded. */
  projectActiveTaskCounts: Record<string, number>;
  totalActiveTaskCount: number;
}

export interface Bootstrap extends Omit<State, 'tasks'>, TaskCounts {}

export interface State {
  projects: Project[];
  tasks: Task[];
  properties: Property[];
  propertyValues: PropertyValue[];
  dayNotes: DayNote[];
  weekNotes: WeekNote[];
  settings: Settings;
}

export type RecurrenceRule =
  | { kind: 'daily' }
  | { kind: 'weekdays' }
  | { kind: 'weekly'; weekday: WeekStartDay }
  | { kind: 'monthly'; day: number };

export interface EnableRecurrence {
  rule: RecurrenceRule;
  /** Client-local Gregorian date, never derived from the server clock. */
  localEnableDate: string;
}

export interface RecurrenceOccurrence {
  seriesId: string;
  scheduledDate: string;
  rule: RecurrenceRule;
  /** At a changeover anchor, the configured schedule beginning the next date. */
  followingRule?: RecurrenceRule;
}

export interface RecurrenceSeries {
  id: string;
  effectiveFrom: string;
  /** Inclusive final scheduled date; null means the series is ongoing. */
  endsOn: string | null;
  createdAt: number;
}

/** Half-open content/schedule interval; a changeover splits this interval. */
export interface RecurrenceInterval {
  id: string;
  seriesId: string;
  startsOn: string;
  endsBefore: string | null;
  rule: RecurrenceRule;
  title: string;
  description: string;
  projectId: string;
}

export interface RecurrenceException {
  seriesId: string;
  scheduledDate: string;
}

/** Immutable creation intent, retained with its operation ID until acknowledged. */
export interface RecurrenceSourceIntent {
  task: Pick<Task, 'title' | 'description' | 'projectId' | 'date' | 'notes'>;
  recurrence: EnableRecurrence;
}
export interface RecurrenceSourceResponse {
  task: Task;
  taskCounts: TaskCounts;
}
