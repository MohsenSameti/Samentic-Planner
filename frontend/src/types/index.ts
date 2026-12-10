export interface Project {
  id: string
  name: string
  color: string
  createdAt: number
  updatedAt: number
}

export interface Task {
  recurrence?: RecurrenceOccurrence;
  id: string
  projectId: string
  title: string
  description: string
  date: string
  status: 'active' | 'completed' | 'skipped' | 'cancelled'
  notes: string
  sortOrder: number
  createdAt: number
  updatedAt: number
}

export interface Property {
  id: string
  name: string
  unit: string
  createdAt: number
  updatedAt: number
}

export interface PropertyValue {
  id: string
  propertyId: string
  date: string
  value: number
}

export interface DayNote {
  date: string
  note: string
}

export interface WeekNote {
  weekStart: string
  note: string
}

/**
 * Numeric day-of-week matching `Date#getDay()`: 0 = Sunday, ..., 6 =
 * Saturday. Mirrored on the frontend so the client and backend agree
 * on the wire format.
 */
export type WeekStartDay = 0 | 1 | 2 | 3 | 4 | 5 | 6

/**
 * Which calendar the UI renders. Storage is always Gregorian ISO
 * (`YYYY-MM-DD`); the choice only affects display (date headers,
 * day-of-month numbers, the `TaskModal` date picker).
 *
 * - `'gregorian'` — the default; no conversion happens.
 * - `'jalali'` — Persian/Jalali. Dates are converted for display and
 *   the date picker switches to a Jalali grid, but the wire format
 *   stays Gregorian.
 */
export type Calendar = 'gregorian' | 'jalali'

/** Supported application interface languages. */
export type Language = 'en' | 'fa'

/**
 * User's *choice* for the theme setting. Persisted in `localStorage`
 * and exposed in the settings UI. The actual applied theme is a
 * subset of this — see `ResolvedTheme`.
 *
 * - `'light'` — force the light palette.
 * - `'dark'` — force the dark palette.
 * - `'system'` — track `prefers-color-scheme` and follow it.
 */
export type Theme = 'light' | 'dark' | 'system'

/**
 * The theme actually applied to the document. Always a concrete
 * `light` / `dark` — never `'system'`, because the OS preference is
 * resolved at the boundary (see `utils/theme.ts#resolveTheme`) and
 * the rest of the app only deals with the applied value.
 */
export type ResolvedTheme = 'light' | 'dark'

/**
 * User-facing settings. The full object is the unit of write — the
 * PUT endpoint replaces the persisted settings wholesale, which is
 * fine because the set of keys is small and known.
 */
export interface Settings {
  /** Which day the week starts on. Default: Saturday (6). */
  weekStart: WeekStartDay
  /** Which calendar to render. Default: 'gregorian'. */
  calendar: Calendar
}

export interface TaskDateRange {
  start: string
  end: string
}

export interface TaskRangeResponse extends TaskDateRange {
  /** Authoritative counts after this read materializes occurrences. */
  taskCounts?: TaskCounts;
  tasks: Task[]
}

export interface TaskCounts {
  projectTaskCounts: Record<string, number>
  totalTaskCount: number
  /** Sidebar compatibility: active, completed and skipped; cancelled excluded. */
  projectActiveTaskCounts: Record<string, number>
  totalActiveTaskCount: number
}

export interface State {
  projects: Project[]
  tasks: Task[]
  properties: Property[]
  propertyValues: PropertyValue[]
  dayNotes: DayNote[]
  weekNotes: WeekNote[]
  settings: Settings
}

export interface Bootstrap extends Omit<State, 'tasks'>, TaskCounts {}

// Auth types
export interface AuthStatus {
  setupRequired: boolean
  /**
   * True when the calling session is already authenticated (i.e. the
   * user has logged in and the session cookie is still within its
   * window). The client uses this on boot to skip the login screen
   * for returning users.
   */
  authenticated: boolean
}

export interface AuthChangePasswordRequest {
  currentPassword: string
  newPassword: string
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

export type RecurrenceTaskChanges = Partial<Pick<Task,
  'title' | 'description' | 'projectId' | 'status' | 'notes' | 'sortOrder'
>>;

export type EditRecurrence =
  | { scope: 'occurrence'; changes: RecurrenceTaskChanges }
  | { scope: 'future'; changes: RecurrenceTaskChanges; rule?: RecurrenceRule };

export interface DeleteRecurrence {
  scope: 'occurrence' | 'future';
}

/** Invalidate cached ranges overlapping this inclusive span; omitted through is unbounded. */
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

export interface EnableRecurrenceResponse extends Task {
  invalidation: RecurrenceInvalidation;
  taskCounts: TaskCounts;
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

/** Task editor output; recurrence scheduling never changes an occurrence date. */
export interface TaskEditorPayload {
  id?: string
  title: string
  description: string
  notes: string
  projectId: string
  date: string
  scope?: 'occurrence' | 'future'
  rule?: RecurrenceRule
}
