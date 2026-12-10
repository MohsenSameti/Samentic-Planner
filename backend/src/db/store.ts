/**
 * SQLite-backed store. Same public API as the previous
 * `JsonStore` so `routes.ts` and tests can swap over with
 * minimal churn.
 *
 * Each instance owns one `Db` (Drizzle connection). By default
 * the connection is the process-wide singleton created from
 * `DATABASE_URL`; tests pass `{ dbPath: ':memory:' }` (or a
 * temp file) to get a fresh, isolated DB per test.
 *
 * No debouncing here — SQLite commits each write synchronously
 * via `better-sqlite3`, so the in-memory state and the on-disk
 * state stay in lockstep without any batching. `shutdown()` is
 * kept as a no-op for API symmetry with the old `JsonStore`
 * (callers still call it on SIGINT/SIGTERM; it just doesn't
 * need to do anything).
 */
import { randomUUID } from 'node:crypto';
import { nextIsoDate, recurrenceMatchesDate } from '../recurrence.js';
import { DeleteRecurrenceSchema, EditRecurrenceSchema, EnableRecurrenceSchema, RecurrenceSourceIntentSchema, TaskDateRangeQuerySchema } from '../validation.js';
import { RecurringTaskDateError, type DeleteRecurrence, type EditRecurrence, type RecurrenceMutationResponse } from '../recurrence-mutations.js';
import { and, count, eq, gt, gte, lte } from 'drizzle-orm';
import type { Database as BetterSqliteDatabase } from 'better-sqlite3';
import {
  getDb,
  openDb,
  resolveDbPath,
  type Db,
} from './client.js';
import { runMigrations } from './migrate.js';
import {
  recurrenceSourceReceipts,
  recurrenceSeries,
  recurrenceIntervals,
  recurrenceExceptions,
  type TaskRow,
  dayNotes,
  properties,
  projects,
  propertyValues,
  settings,
  tasks,
  weekNotes,
} from './schema.js';
import type {
  RecurrenceSourceIntent,
  EnableRecurrence,
  Bootstrap,
  DayNote,
  Project,
  Property,
  PropertyValue,
  Settings,
  State,
  Task,
  TaskCounts,
  TaskDateRange,
  WeekNote,
} from '../types.js';

/** Options accepted by the `DbStore` constructor. */
export interface DbStoreOptions {
  /**
   * Override the DB path. Useful for tests (`:memory:`) or for
   * pointing at a non-default file. If omitted, falls back to
   * `process.env.DATABASE_URL` (resolved by `resolveDbPath`).
   */
  dbPath?: string;
}

/**
 * Construct a fresh Drizzle connection for a given path. Kept
 * internal so callers always go through `DbStore` and don't
 * need to know about the client module.
 */
function buildDb(dbPath: string): Db {
  return openDb(resolveDbPath(dbPath));
}

/**
 * Map a Drizzle row from `settings` to the wire-format
 * `Settings` object the API returns. Centralised so the type
 * narrowing (Zod's `weekStart` is a plain `number` but we
 * promised callers a `WeekStartDay`) lives in one place.
 *
 * `passwordHash` is intentionally excluded — it is internal
 * state used only by the auth layer.
 */
function mapSettingsRow(row: {
  weekStart: number;
  calendar: string;
}): Settings {
  // Runtime narrowing — `Settings.weekStart` is `0 | 1 | 2 | 3
  // | 4 | 5 | 6`, the schema already enforces this via the
  // `min(0).max(6).int()` constraints on the API write path.
  return {
    weekStart: row.weekStart as Settings['weekStart'],
    calendar: row.calendar as Settings['calendar'],
  };
}

/**
 * SQLite-backed store. See the module-level docblock for
 * design notes; the public method list below mirrors
 * `JsonStore` so call sites stay the same.
 */
export class DbStore {
  private readonly db: Db;
  /** Holds the `dbPath` this instance was opened with, mainly
   *  for diagnostics / test introspection. */
  private readonly dbPath: string;
  /** Exact retry evidence; free-form notes cannot identify an applied reason. */
  private readonly appliedTaskStatusChanges = new Map<string, {
    status: 'skipped' | 'cancelled';
    reason: string;
    notes: string;
    updatedAt: number;
  }>();

  constructor(options: DbStoreOptions = {}) {
    if (options.dbPath !== undefined) {
      this.db = buildDb(options.dbPath);
      this.dbPath = resolveDbPath(options.dbPath);
    } else {
      // Reuse the process-wide singleton.
      this.db = getDb();
      this.dbPath = resolveDbPath(process.env.DATABASE_URL);
    }
    // Make sure the schema exists. Idempotent — `migrate()`
    // records applied migrations and skips them on subsequent
    // runs. Doing this here means tests don't have to call
    // `runMigrations` separately.
    runMigrations(this.db);
    this.seedIfEmpty();
  }

  /**
   * Seed the default "General" project + default settings row
   * if the DB is empty. Idempotent: a no-op once the seed has
   * run.
   *
   * The two writes are wrapped in a transaction so the seed is
   * all-or-nothing — callers never observe a half-seeded DB.
   */
  private seedIfEmpty(): void {
    const projectCount = this.db.select({ c: projects.id }).from(projects).all().length;
    const settingsRow = this.db.select().from(settings).limit(1).all()[0];

    if (projectCount === 0 && settingsRow === undefined) {
      const now = Date.now();
      this.db.transaction((tx) => {
        tx.insert(projects).values({
          id: 'default',
          name: 'General',
          color: '#E74C3C',
          createdAt: now,
          updatedAt: now,
        }).run();
        tx.insert(settings).values({
          id: 1,
          weekStart: 6,
          calendar: 'gregorian',
          passwordHash: null,
          updatedAt: now,
        }).run();
      });
    } else if (projectCount === 0) {
      // Settings row exists but no projects — partial seed.
      const now = Date.now();
      this.db.insert(projects).values({
        id: 'default',
        name: 'General',
        color: '#E74C3C',
        createdAt: now,
        updatedAt: now,
      }).run();
    } else if (settingsRow === undefined) {
      // Projects exist but no settings — fill it in.
      this.db.insert(settings).values({
        id: 1,
        weekStart: 6,
        calendar: 'gregorian',
        passwordHash: null,
        updatedAt: Date.now(),
      }).run();
    }
  }

  // --- Lifecycle -------------------------------------------------------

  /**
   * No-op for SQLite — writes are already durable on return.
   * Kept for API symmetry with `JsonStore` so existing signal
   * handlers don't need to know which store they're dealing
   * with.
   */
  public shutdown(): void {
    // intentionally empty
  }

  // --- Read API --------------------------------------------------------

  public getProjects(): Project[] {
    return this.db.select().from(projects).all() as Project[];
  }

  public getTasks(): Task[] {
    return this.db.select().from(tasks).all().map(row => this.mapTask(row));
  }

  private mapTask(row: TaskRow): Task {
    const { seriesId, scheduledDate, ...task } = row;
    if (!seriesId || !scheduledDate) return task;
    const intervals = this.db.select().from(recurrenceIntervals)
      .where(eq(recurrenceIntervals.seriesId, seriesId)).all()
      .sort((left, right) => left.startsOn.localeCompare(right.startsOn));
    // The original source may precede the generation boundary.
    const interval = intervals.find(item => item.startsOn <= scheduledDate
      && (item.endsBefore === null || scheduledDate < item.endsBefore)) ?? intervals[0];
    if (!interval) throw new Error('Occurrence has no recurrence interval');
    const following = intervals.find(item => item.startsOn === nextIsoDate(scheduledDate));
    const followingRule = following && JSON.stringify(following.rule) !== JSON.stringify(interval.rule)
      ? following.rule : undefined;
    return { ...task, recurrence: {
      seriesId, scheduledDate, rule: interval.rule,
      ...(followingRule ? { followingRule } : {}),
    } };
  }

  public getTasksInRange(range: TaskDateRange): Task[] {
    TaskDateRangeQuerySchema.parse(range);
    return this.db.transaction(() => {
      const series = this.db.select().from(recurrenceSeries).all();
      for (const item of series) {
        const intervals = this.db.select().from(recurrenceIntervals)
          .where(eq(recurrenceIntervals.seriesId, item.id)).all();
        let date = range.start;
        for (let index = 0; index < 7; index++, date = nextIsoDate(date)) {
          if (date < item.effectiveFrom || (item.endsOn !== null && date > item.endsOn)) continue;
          const interval = intervals.find(part => part.startsOn <= date
            && (part.endsBefore === null || date < part.endsBefore));
          if (!interval || !recurrenceMatchesDate(interval.rule, date)) continue;
          const identity = and(eq(tasks.seriesId, item.id), eq(tasks.scheduledDate, date));
          if (this.db.select({ id: tasks.id }).from(tasks).where(identity).get()) continue;
          if (this.db.select().from(recurrenceExceptions).where(and(
            eq(recurrenceExceptions.seriesId, item.id), eq(recurrenceExceptions.scheduledDate, date),
          )).get()) continue;
          const now = Date.now();
          this.db.insert(tasks).values({
            id: randomUUID(), seriesId: item.id, scheduledDate: date,
            title: interval.title, description: interval.description, projectId: interval.projectId,
            date, status: 'active', notes: '', sortOrder: this.nextActiveSortOrder(date),
            createdAt: now, updatedAt: now,
          }).run();
        }
      }
      return this.db.select().from(tasks)
        .where(and(gte(tasks.date, range.start), lte(tasks.date, range.end)))
        .all().map(row => this.mapTask(row));
    }, { behavior: 'immediate' });
  }

  /** Create/replay an owned source, or convert only the source bound to this receipt. */
  public saveRecurrenceSource(operationId: string, input: RecurrenceSourceIntent, enable = false): Task | 'conflict' | 'deleted' | 'missing' {
    const intent = RecurrenceSourceIntentSchema.parse(input);
    const serialized = JSON.stringify(intent);
    return this.db.transaction(() => {
      let receipt = this.db.select().from(recurrenceSourceReceipts)
        .where(eq(recurrenceSourceReceipts.operationId, operationId)).get();
      if (!receipt) {
        if (enable) return 'missing';
        const now = Date.now();
        const task = this.addTask({ ...intent.task, id: randomUUID(), status: 'active', sortOrder: 0, createdAt: now, updatedAt: now });
        receipt = { operationId, taskId: task.id, intent: serialized, convertedSeriesId: null };
        this.db.insert(recurrenceSourceReceipts).values(receipt).run();
      }
      if (receipt.intent !== serialized) return 'conflict';
      const row = this.db.select().from(tasks).where(eq(tasks.id, receipt.taskId)).get();
      if (!row) return 'deleted';
      if (!enable) return this.mapTask(row);
      if (receipt.convertedSeriesId) {
        return row.seriesId === receipt.convertedSeriesId ? this.mapTask(row) : 'conflict';
      }
      if (row.seriesId) return 'conflict';
      const converted = this.enableRecurrence(row.id, intent.recurrence);
      if (!converted || converted === 'conflict') throw new Error('Source conversion failed');
      this.db.update(recurrenceSourceReceipts).set({ convertedSeriesId: converted.recurrence!.seriesId })
        .where(eq(recurrenceSourceReceipts.operationId, operationId)).run();
      return converted;
    }, { behavior: 'immediate' });
  }

  public enableRecurrence(id: string, input: EnableRecurrence): Task | null | 'conflict' {
    const { rule, localEnableDate } = EnableRecurrenceSchema.parse(input);
    return this.db.transaction(() => {
      const source = this.db.select().from(tasks).where(eq(tasks.id, id)).get();
      if (!source) return null;
      if (source.seriesId) return 'conflict';
      // Legacy generic writes accepted regex-only dates; conversion requires a real date.
      EnableRecurrenceSchema.parse({ rule, localEnableDate: source.date });
      const seriesId = randomUUID();
      const effectiveFrom = source.date > localEnableDate ? source.date : localEnableDate;
      this.db.insert(recurrenceSeries).values({ id: seriesId, effectiveFrom, endsOn: null, createdAt: Date.now() }).run();
      this.db.insert(recurrenceIntervals).values({
        id: randomUUID(), seriesId, startsOn: effectiveFrom, endsBefore: null, rule,
        title: source.title, description: source.description, projectId: source.projectId,
      }).run();
      this.db.update(tasks).set({ seriesId, scheduledDate: source.date }).where(eq(tasks.id, id)).run();
      return this.mapTask({ ...source, seriesId, scheduledDate: source.date });
    }, { behavior: 'immediate' });
  }

  /** Scoped commands never return full history; callers invalidate the returned span
   * and reload only visible/cached weeks. Counts describe the committed mutation.
   */
  public editRecurrence(id: string, input: EditRecurrence): RecurrenceMutationResponse | null | 'not-recurring' {
    const command = EditRecurrenceSchema.parse(input);
    return this.db.transaction(() => {
      const source = this.db.select().from(tasks).where(eq(tasks.id, id)).get();
      if (!source) return null;
      if (!source.seriesId || !source.scheduledDate) return 'not-recurring';
      const seriesId = source.seriesId;
      const anchor = source.scheduledDate;
      const rule = command.scope === 'future' ? command.rule : undefined;
      const contentChanged = command.changes.title !== undefined
        || command.changes.description !== undefined || command.changes.projectId !== undefined;
      if (command.scope === 'future' && (contentChanged || rule)) {
        // Explicit future content edits replace the full content of future overrides.
        // Lifecycle/notes-only edits do not accidentally promote a local override.
        const content = {
          title: command.changes.title ?? source.title,
          description: command.changes.description ?? source.description,
          projectId: command.changes.projectId ?? source.projectId,
        };
        const intervals = this.db.select().from(recurrenceIntervals)
          .where(eq(recurrenceIntervals.seriesId, seriesId)).all()
          .sort((left, right) => left.startsOn.localeCompare(right.startsOn));
        const anchorRule = this.mapTask(source).recurrence!.rule;
        for (const interval of intervals) {
          if (interval.endsBefore !== null && interval.endsBefore <= anchor) continue;
          if (rule) {
            if (interval.startsOn < anchor) {
              this.db.update(recurrenceIntervals).set({ endsBefore: anchor }).where(eq(recurrenceIntervals.id, interval.id)).run();
            } else {
              this.db.delete(recurrenceIntervals).where(eq(recurrenceIntervals.id, interval.id)).run();
            }
          } else if (interval.startsOn < anchor) {
            this.db.update(recurrenceIntervals).set({ endsBefore: anchor }).where(eq(recurrenceIntervals.id, interval.id)).run();
            this.db.insert(recurrenceIntervals).values({ ...interval, ...content, id: randomUUID(), startsOn: anchor }).run();
          } else {
            this.db.update(recurrenceIntervals).set(content).where(eq(recurrenceIntervals.id, interval.id)).run();
          }
        }
        if (rule) {
          // An anchor is an occurrence even when it does not match the new rule.
          // The rule interval starts on the following date; effectiveFrom and
          // existing endsOn still constrain all lazy generation.
          this.db.insert(recurrenceIntervals).values({
            id: randomUUID(), seriesId, startsOn: anchor, endsBefore: nextIsoDate(anchor),
            rule: anchorRule, ...content,
          }).run();
          this.db.insert(recurrenceIntervals).values({
            id: randomUUID(), seriesId, startsOn: nextIsoDate(anchor), endsBefore: null,
            rule, ...content,
          }).run();
        }
        const futureRows = this.db.select().from(tasks)
          .where(and(eq(tasks.seriesId, seriesId), gte(tasks.scheduledDate, anchor))).all();
        for (const row of futureRows) {
          if (rule && row.scheduledDate! > anchor && !recurrenceMatchesDate(rule, row.scheduledDate!)) {
            // Schedule exclusions are not explicit user deletions/tombstones.
            this.db.delete(tasks).where(eq(tasks.id, row.id)).run();
          } else {
            this.db.update(tasks).set({ ...content, updatedAt: Date.now() }).where(eq(tasks.id, row.id)).run();
          }
        }
      }
      const task = this.updateTask(id, { ...command.changes, updatedAt: Date.now() });
      return {
        task, taskCounts: this.getTaskCounts(),
        invalidation: { seriesId, from: anchor, ...(command.scope === 'occurrence' ? { through: anchor } : {}) },
      };
    }, { behavior: 'immediate' });
  }

  public deleteRecurrence(id: string, input: DeleteRecurrence): RecurrenceMutationResponse | null | 'not-recurring' {
    const { scope } = DeleteRecurrenceSchema.parse(input);
    return this.db.transaction(() => {
      const source = this.db.select().from(tasks).where(eq(tasks.id, id)).get();
      if (!source) return null;
      if (!source.seriesId || !source.scheduledDate) return 'not-recurring';
      if (scope === 'occurrence') {
        this.deleteTask(id);
      } else {
        this.endRecurrence(source.seriesId, source.scheduledDate, false);
      }
      return {
        task: null, taskCounts: this.getTaskCounts(),
        invalidation: { seriesId: source.seriesId, from: source.scheduledDate, ...(scope === 'occurrence' ? { through: source.scheduledDate } : {}) },
      };
    }, { behavior: 'immediate' });
  }

  public stopRecurrence(id: string): RecurrenceMutationResponse | null | 'not-recurring' {
    return this.db.transaction(() => {
      const source = this.db.select().from(tasks).where(eq(tasks.id, id)).get();
      if (!source) return null;
      if (!source.seriesId || !source.scheduledDate) return 'not-recurring';
      this.endRecurrence(source.seriesId, source.scheduledDate, true);
      return {
        task: this.mapTask(source), taskCounts: this.getTaskCounts(),
        invalidation: { seriesId: source.seriesId, from: nextIsoDate(source.scheduledDate) },
      };
    }, { behavior: 'immediate' });
  }

  private endRecurrence(seriesId: string, anchor: string, keepAnchor: boolean): void {
    const series = this.db.select().from(recurrenceSeries).where(eq(recurrenceSeries.id, seriesId)).get();
    if (!series) throw new Error('Occurrence has no series');
    const previous = new Date(`${anchor}T00:00:00.000Z`);
    previous.setUTCDate(previous.getUTCDate() - 1);
    const boundary = keepAnchor ? anchor : previous.toISOString().slice(0, 10);
    // Repeated or earlier commands may shorten, but can never reopen a series.
    const endsOn = series.endsOn !== null && series.endsOn < boundary ? series.endsOn : boundary;
    this.db.update(recurrenceSeries).set({ endsOn }).where(eq(recurrenceSeries.id, seriesId)).run();
    this.db.delete(tasks).where(and(eq(tasks.seriesId, seriesId),
      keepAnchor ? gt(tasks.scheduledDate, anchor) : gte(tasks.scheduledDate, anchor),
    )).run();
  }

  public getTaskCounts(): TaskCounts {
    const projectTaskCounts: Record<string, number> = Object.fromEntries(
      this.getProjects().map((project) => [project.id, 0]),
    );
    const projectActiveTaskCounts = { ...projectTaskCounts };
    const groupedCounts = this.db
      .select({ projectId: tasks.projectId, status: tasks.status, taskCount: count() })
      .from(tasks)
      .groupBy(tasks.projectId, tasks.status)
      .all();
    let totalTaskCount = 0;
    let totalActiveTaskCount = 0;
    for (const row of groupedCounts) {
      totalTaskCount += row.taskCount;
      if (Object.hasOwn(projectTaskCounts, row.projectId)) {
        projectTaskCounts[row.projectId] = (projectTaskCounts[row.projectId] ?? 0) + row.taskCount;
      }
      if (row.status !== 'cancelled') {
        totalActiveTaskCount += row.taskCount;
        if (Object.hasOwn(projectActiveTaskCounts, row.projectId)) {
          projectActiveTaskCounts[row.projectId] = (projectActiveTaskCounts[row.projectId] ?? 0) + row.taskCount;
        }
      }
    }
    return { projectTaskCounts, totalTaskCount, projectActiveTaskCounts, totalActiveTaskCount };
  }

  public getProperties(): Property[] {
    return this.db.select().from(properties).all() as Property[];
  }

  public getPropertyValues(): PropertyValue[] {
    return this.db.select().from(propertyValues).all() as PropertyValue[];
  }

  public getDayNotes(): DayNote[] {
    return this.db.select().from(dayNotes).all() as DayNote[];
  }

  public getWeekNotes(): WeekNote[] {
    return this.db.select().from(weekNotes).all() as WeekNote[];
  }

  public getSettings(): Settings {
    const row = this.db.select().from(settings).limit(1).all()[0];
    if (!row) {
      // Shouldn't happen post-seed, but keep the API total.
      return { weekStart: 6, calendar: 'gregorian' };
    }
    return mapSettingsRow(row);
  }

  public getState(): State {
    return {
      projects: this.getProjects(),
      tasks: this.getTasks(),
      properties: this.getProperties(),
      propertyValues: this.getPropertyValues(),
      dayNotes: this.getDayNotes(),
      weekNotes: this.getWeekNotes(),
      settings: this.getSettings(),
    };
  }

  public getBootstrap(): Bootstrap {
    return {
      projects: this.getProjects(),
      properties: this.getProperties(),
      propertyValues: this.getPropertyValues(),
      dayNotes: this.getDayNotes(),
      weekNotes: this.getWeekNotes(),
      settings: this.getSettings(),
      ...this.getTaskCounts(),
    };
  }

  // --- Underlying client ----------------------------------------------

  /**
   * Return the raw `better-sqlite3` connection backing this store.
   * Used by the session store constructor, which needs the raw
   * SQLite handle (Drizzle is not involved in session management).
   */
  public getUnderlyingClient(): BetterSqliteDatabase {
    return this.db.$client;
  }

  // --- Password Hash (internal, not exposed via API) -------------------

  /** Get the stored password hash. Returns `null` when no password
   *  has been set yet (first-run / setup mode). */
  public getPasswordHash(): string | null {
    const row = this.db.select().from(settings).limit(1).all()[0];
    return row?.passwordHash ?? null;
  }

  /** Store a bcrypt password hash in the settings row. */
  public setPasswordHash(hash: string): void {
    this.db
      .update(settings)
      .set({ passwordHash: hash, updatedAt: Date.now() })
      .run();
  }

  // --- Settings --------------------------------------------------------

  public updateSettings(next: Settings): Settings {
    // The settings row is a singleton addressed by `id = 1`,
    // so the `.update(settings)` call intentionally omits a
    // `.where(...)` clause — there's exactly one row and
    // updating it is the entire operation. The seed in
    // `seedIfEmpty()` guarantees the row exists by the time
    // any caller reaches this method.
    this.db
      .update(settings)
      .set({
        weekStart: next.weekStart,
        calendar: next.calendar,
        updatedAt: Date.now(),
      })
      .run();
    return this.getSettings();
  }

  // --- Projects --------------------------------------------------------

  public addProject(project: Project): Project {
    this.db.insert(projects).values(project).run();
    return project;
  }

  public updateProject(id: string, data: Partial<Project>): Project | null {
    const existing = this.db
      .select()
      .from(projects)
      .where(eq(projects.id, id))
      .limit(1)
      .all()[0];
    if (!existing) return null;
    const merged = { ...existing, ...data, id: existing.id };
    this.db.update(projects).set(merged).where(eq(projects.id, id)).run();
    return merged;
  }

  public deleteProject(id: string): boolean {
    return this.db.transaction(() => {
      this.db.update(tasks).set({ projectId: '' }).where(eq(tasks.projectId, id)).run();
      this.db.update(recurrenceIntervals).set({ projectId: '' })
        .where(eq(recurrenceIntervals.projectId, id)).run();
      return this.db.delete(projects).where(eq(projects.id, id)).run().changes > 0;
    }, { behavior: 'immediate' });
  }

  // --- Tasks -----------------------------------------------------------

  private nextActiveSortOrder(date: string, excludingTaskId?: string): number {
    const orderedActiveTasks = this.db
      .select({ id: tasks.id, sortOrder: tasks.sortOrder, createdAt: tasks.createdAt })
      .from(tasks)
      .where(and(eq(tasks.date, date), eq(tasks.status, 'active')))
      .all()
      .filter((task) => task.id !== excludingTaskId)
      .sort((left, right) =>
        left.sortOrder - right.sortOrder
        || left.createdAt - right.createdAt
        || left.id.localeCompare(right.id)
      );

    const lastOrder = orderedActiveTasks.at(-1)?.sortOrder;
    if (lastOrder === undefined) return 0;
    const nextOrder = lastOrder + 1;
    if (Number.isFinite(nextOrder) && nextOrder > lastOrder) return nextOrder;

    // A finite number may have no representable successor. Normalize only
    // this exceptional append case, preserving the current total order.
    orderedActiveTasks.forEach((task, index) => {
      this.db.update(tasks).set({ sortOrder: index }).where(eq(tasks.id, task.id)).run();
    });
    return orderedActiveTasks.length;
  }

  public addTask(task: Task): Task {
    const ordinaryTask: Task = {
      id: task.id, projectId: task.projectId, title: task.title,
      description: task.description, date: task.date, status: task.status,
      notes: task.notes, sortOrder: task.sortOrder,
      createdAt: task.createdAt, updatedAt: task.updatedAt,
    };
    let savedTask: Task = ordinaryTask;
    this.db.transaction(() => {
      const sortOrder = task.status === 'active'
        ? this.nextActiveSortOrder(task.date)
        : task.sortOrder;
      savedTask = { ...ordinaryTask, sortOrder };
      this.db.insert(tasks).values(savedTask).run();
    });
    return savedTask;
  }

  public updateTask(id: string, data: Partial<Task>): Task | null {
    const existing = this.db
      .select()
      .from(tasks)
      .where(eq(tasks.id, id))
      .limit(1)
      .all()[0];
    if (!existing) return null;
    const mergedDate = data.date ?? existing.date;
    if (existing.seriesId && mergedDate !== existing.date) throw new RecurringTaskDateError();
    const mergedStatus = data.status ?? existing.status;
    const needsActivePlacement = mergedStatus === 'active'
      && (existing.status !== 'active' || mergedDate !== existing.date);
    const sortOrder = needsActivePlacement
      ? this.nextActiveSortOrder(mergedDate, existing.id)
      : data.sortOrder ?? existing.sortOrder;
    const { recurrence: _recurrence, ...updates } = data;
    const merged = {
      ...existing, ...updates, sortOrder, id: existing.id,
      // Linkage is owned exclusively by recurrence commands, even for callers
      // whose structurally assignable objects carry extra storage fields.
      seriesId: existing.seriesId, scheduledDate: existing.scheduledDate,
    };
    this.db.update(tasks).set(merged).where(eq(tasks.id, id)).run();
    this.appliedTaskStatusChanges.delete(id);
    return this.mapTask(merged);
  }

  public changeTaskStatus(
    id: string,
    status: 'skipped' | 'cancelled',
    reason: string,
  ): Task | null | 'conflict' {
    const label = status === 'skipped' ? 'Skip reason' : 'Cancellation reason';
    const entry = reason.trim() ? `${label}: ${reason}` : '';
    const result = this.db.transaction(() => {
      const existing = this.db.select().from(tasks).where(eq(tasks.id, id)).get();
      if (!existing) return null;
      if (existing.status === status) {
        // Labels may occur anywhere in a multiline reason. Only exact evidence
        // from an applied command can establish a retry; missing evidence
        // (including after restart) conservatively means conflict.
        const applied = this.appliedTaskStatusChanges.get(id);
        const isRetry = applied?.status === status && applied.reason === reason
          && applied.notes === existing.notes && applied.updatedAt === existing.updatedAt;
        return !entry || isRetry ? this.mapTask(existing) : 'conflict';
      }
      if (existing.status === 'cancelled' || existing.status === 'skipped') return 'conflict';
      const notes = entry
        ? `${existing.notes}${existing.notes ? '\n' : ''}${entry}`
        : existing.notes;
      return this.updateTask(id, { status, notes, updatedAt: Date.now() });
    });
    // Record only after the transaction commits. A successful nonempty request
    // is either a newly applied command or an already verified exact retry.
    if (result && result !== 'conflict' && entry) {
      this.appliedTaskStatusChanges.set(id, {
        status, reason, notes: result.notes, updatedAt: result.updatedAt,
      });
    }
    return result;
  }

  public deleteTask(id: string): boolean {
    const removed = this.db.transaction(() => {
      const task = this.db.select().from(tasks).where(eq(tasks.id, id)).get();
      if (!task) return false;
      if (task.seriesId && task.scheduledDate) {
        this.db.insert(recurrenceExceptions).values({ seriesId: task.seriesId, scheduledDate: task.scheduledDate })
          .onConflictDoNothing().run();
      }
      return this.db.delete(tasks).where(eq(tasks.id, id)).run().changes > 0;
    }, { behavior: 'immediate' });
    this.appliedTaskStatusChanges.delete(id);
    return removed;
  }

  // --- Properties ------------------------------------------------------

  public addProperty(prop: Property): Property {
    this.db.insert(properties).values(prop).run();
    return prop;
  }

  public updateProperty(id: string, data: Partial<Property>): Property | null {
    const existing = this.db
      .select()
      .from(properties)
      .where(eq(properties.id, id))
      .limit(1)
      .all()[0];
    if (!existing) return null;
    const merged = { ...existing, ...data, id: existing.id };
    this.db.update(properties).set(merged).where(eq(properties.id, id)).run();
    return merged;
  }

  public deleteProperty(id: string): boolean {
    // Cascade is handled by the FK on `property_values`
    // (`onDelete: 'cascade'`); the related rows are deleted
    // automatically as part of the same statement.
    const result = this.db.delete(properties).where(eq(properties.id, id)).run();
    return result.changes > 0;
  }

  // --- Property Values -------------------------------------------------
  // Upsert semantics: a non-zero value replaces or inserts; a
  // zero value (or omitted one) removes the existing row. Same
  // contract the JSON store exposed, so the frontend's
  // "send 0 to clear" behavior stays intact.

  public setPropertyValue(pv: PropertyValue): PropertyValue {
    const existing = this.db
      .select()
      .from(propertyValues)
      .where(
        and(
          eq(propertyValues.propertyId, pv.propertyId),
          eq(propertyValues.date, pv.date)
        )
      )
      .limit(1)
      .all()[0];

    if (existing) {
      if (pv.value && pv.value !== 0) {
        this.db
          .update(propertyValues)
          .set({ value: pv.value })
          .where(eq(propertyValues.id, existing.id))
          .run();
      } else {
        this.db
          .delete(propertyValues)
          .where(eq(propertyValues.id, existing.id))
          .run();
      }
    } else if (pv.value && pv.value !== 0) {
      this.db.insert(propertyValues).values(pv).run();
    }
    return pv;
  }

  // --- Day Notes -------------------------------------------------------

  public setDayNote(note: DayNote): DayNote {
    const existing = this.db
      .select()
      .from(dayNotes)
      .where(eq(dayNotes.date, note.date))
      .limit(1)
      .all()[0];

    if (existing) {
      if (note.note && note.note.trim()) {
        this.db
          .update(dayNotes)
          .set({ note: note.note })
          .where(eq(dayNotes.date, note.date))
          .run();
      } else {
        this.db.delete(dayNotes).where(eq(dayNotes.date, note.date)).run();
      }
    } else if (note.note && note.note.trim()) {
      this.db.insert(dayNotes).values(note).run();
    }
    return note;
  }

  // --- Week Notes ------------------------------------------------------

  public setWeekNote(note: WeekNote): WeekNote {
    const existing = this.db
      .select()
      .from(weekNotes)
      .where(eq(weekNotes.weekStart, note.weekStart))
      .limit(1)
      .all()[0];

    if (existing) {
      if (note.note && note.note.trim()) {
        this.db
          .update(weekNotes)
          .set({ note: note.note })
          .where(eq(weekNotes.weekStart, note.weekStart))
          .run();
      } else {
        this.db.delete(weekNotes).where(eq(weekNotes.weekStart, note.weekStart)).run();
      }
    } else if (note.note && note.note.trim()) {
      this.db.insert(weekNotes).values(note).run();
    }
    return note;
  }
}

/**
 * Default singleton — module caching guarantees one instance
 * per process. Production code (`index.ts`) and any code that
 * doesn't need test isolation uses this directly.
 */
export const store = new DbStore();

/**
 * Wire up signal handlers so `process.exit` flushes the
 * underlying SQLite handle. Mirrors the `JsonStore` era; the
 * `shutdown()` call is a no-op on the store itself but we still
 * want to close the underlying `better-sqlite3` connection so
 * WAL checkpoints land.
 *
 * `process.on` stacks handlers additively, but this module is
 * loaded only once per process (Node's module cache), so these
 * fire exactly once per signal.
 */
process.on('SIGINT', () => store.shutdown());
process.on('SIGTERM', () => store.shutdown());