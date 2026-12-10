import { z } from 'zod';

// --- Shared primitives -------------------------------------------------
// Lifted into named constants so the regex is parsed once at module load
// and the patterns are documented in one place.

const HEX_COLOR = /^#([0-9A-F]{3}){1,2}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [yearText, monthText, dayText] = value.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false;

  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

const IsoDateSchema = z.string().refine(isRealIsoDate, 'Must be a real ISO date (YYYY-MM-DD)');

/** Exactly one inclusive seven-day range, addressed with Gregorian ISO dates. */
export const TaskDateRangeQuerySchema = z.object({
  start: IsoDateSchema,
  end: IsoDateSchema,
}).strict().superRefine(({ start, end }, context) => {
  // Zod runs this object refinement even when a field's `.refine()` has failed.
  if (!isRealIsoDate(start) || !isRealIsoDate(end)) return;

  const startTime = Date.parse(`${start}T00:00:00.000Z`);
  const endTime = Date.parse(`${end}T00:00:00.000Z`);
  if (endTime - startTime !== 6 * 24 * 60 * 60 * 1000) {
    context.addIssue({
      code: 'custom',
      path: ['end'],
      message: 'The inclusive task range must contain exactly seven dates',
    });
  }
});

// --- Projects ----------------------------------------------------------

export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(100),
  color: z.string().regex(HEX_COLOR, 'Must be a hex color (e.g. #E74C3C)'),
  createdAt: z.number().int().positive(),
  updatedAt: z.number().int().positive(),
});

export const CreateProjectSchema = ProjectSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const UpdateProjectSchema = ProjectSchema.partial();

// --- Tasks -------------------------------------------------------------

export const TaskSchema = z.object({
  id: z.string().min(1),
  projectId: z.string(),
  title: z.string().min(1).max(500),
  description: z.string(),
  date: z.string().regex(ISO_DATE, 'Must be ISO date (YYYY-MM-DD)'),
  status: z.enum(['active', 'completed', 'skipped', 'cancelled']),
  notes: z.string(),
  sortOrder: z.number().finite(),
  createdAt: z.number().int().positive(),
  updatedAt: z.number().int().positive(),
});

export const CreateTaskSchema = TaskSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  sortOrder: true,
});

export const UpdateTaskSchema = TaskSchema.partial();

// A command payload only; reasons are appended to Task.notes, never stored separately.
export const TaskStatusChangeSchema = z.object({
  status: z.enum(['skipped', 'cancelled']),
  reason: z.string().default(''),
});

// --- Properties --------------------------------------------------------

export const PropertySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(100),
  unit: z.string().max(50),
  createdAt: z.number().int().positive(),
  updatedAt: z.number().int().positive(),
});

export const CreatePropertySchema = PropertySchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const UpdatePropertySchema = PropertySchema.partial();

// --- Property Values ---------------------------------------------------

export const PropertyValueSchema = z.object({
  id: z.string().min(1),
  propertyId: z.string().min(1),
  date: z.string().regex(ISO_DATE, 'Must be ISO date (YYYY-MM-DD)'),
  value: z.number(),
});

export const CreatePropertyValueSchema = PropertyValueSchema.omit({
  id: true,
});

// --- Day / Week Notes --------------------------------------------------

export const DayNoteSchema = z.object({
  date: z.string().regex(ISO_DATE, 'Must be ISO date (YYYY-MM-DD)'),
  note: z.string(),
});

export const WeekNoteSchema = z.object({
  weekStart: z.string().regex(ISO_DATE, 'Must be ISO date (YYYY-MM-DD)'),
  note: z.string(),
});

// --- Settings ----------------------------------------------------------

/**
 * Numeric day-of-week, 0 (Sunday) .. 6 (Saturday). Matches
 * `Date#getDay()`. Stored as a number rather than a name so the
 * client doesn't need to maintain a parallel string→number table.
 */
export const WeekStartDaySchema = z
  .number()
  .int()
  .min(0)
  .max(6);

/**
 * Supported calendar systems. Mirrored on the frontend in
 * `types/index.ts` so the wire format stays in lockstep. Adding a
 * new calendar (e.g. Hijri) is a one-line change here plus the
 * same literal-union update on the frontend.
 */
export const CalendarSchema = z.enum(['gregorian', 'jalali']);

/**
 * Settings body for PUT /settings. All fields are required so a
 * partial update can't accidentally leave the client/server out of
 * sync on defaults.
 */
export const SettingsSchema = z.object({
  weekStart: WeekStartDaySchema,
  calendar: CalendarSchema,
});

// --- ID param ----------------------------------------------------------
// Used for any `/:id` style route. Centralized so the length check isn't
// repeated in every handler.

export const IdParamSchema = z.object({
  id: z.string().min(1),
});

// --- Auth --------------------------------------------------------------

/**
 * Login body. Only requires a non-empty password — no username
 * field because this is single-user auth.
 */
export const LoginSchema = z.object({
  password: z.string().min(1, 'Password is required'),
});

/**
 * First-run password setup. Enforces a minimum length of 8
 * characters to avoid trivially weak passwords.
 */
export const SetupSchema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

/**
 * Change password body. Verifies the current password before
 * accepting the new one.
 */
export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

// Rule parameters are exclusive: generic task writes never accept linkage.
export const RecurrenceRuleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('daily') }).strict(),
  z.object({ kind: z.literal('weekdays') }).strict(),
  z.object({ kind: z.literal('weekly'), weekday: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]) }).strict(),
  z.object({ kind: z.literal('monthly'), day: z.number().int().min(1).max(31) }).strict(),
]);
export const EnableRecurrenceSchema = z.object({
  rule: RecurrenceRuleSchema,
  localEnableDate: IsoDateSchema,
}).strict();

export const RecurrenceSourceIntentSchema = z.object({
  task: TaskSchema.pick({ title: true, description: true, projectId: true, date: true, notes: true })
    .extend({ date: IsoDateSchema }).strict(),
  recurrence: EnableRecurrenceSchema,
}).strict();

const RecurrenceTaskChangesSchema = TaskSchema.pick({
  title: true, description: true, projectId: true,
  status: true, notes: true, sortOrder: true,
}).partial().strict();

export const EditRecurrenceSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('occurrence'), changes: RecurrenceTaskChangesSchema }).strict(),
  z.object({ scope: z.literal('future'), changes: RecurrenceTaskChangesSchema, rule: RecurrenceRuleSchema.optional() }).strict(),
]);
export const DeleteRecurrenceSchema = z.object({ scope: z.enum(['occurrence', 'future']) }).strict();
export const StopRecurrenceSchema = z.object({}).strict();
