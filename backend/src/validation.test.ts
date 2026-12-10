/**
 * Unit tests for the Zod validation schemas in `validation.ts`.
 *
 * These schemas are the only line of defence against malformed data
 * entering the store via the API. Tests cover both happy-path parsing
 * and the rejection cases we rely on for input safety.
 */
import { describe, it, expect } from 'vitest'
import {
  CreateProjectSchema,
  UpdateProjectSchema,
  CreateTaskSchema,
  UpdateTaskSchema,
  CreatePropertySchema,
  UpdatePropertySchema,
  CreatePropertyValueSchema,
  DayNoteSchema,
  WeekNoteSchema,
  SettingsSchema,
  IdParamSchema,
  TaskDateRangeQuerySchema,
} from './validation.js'


describe('TaskDateRangeQuerySchema', () => {
  it.each([
    ['not-a-date', '2024-03-03', 'malformed start'],
    ['', '2024-03-03', 'empty start'],
    ['2024-13-01', '2024-03-03', 'out-of-range start month'],
    ['2024-02-26', 'not-a-date', 'malformed end'],
    ['2024-02-26', '', 'empty end'],
    ['2024-02-26', '2024-13-03', 'out-of-range end month'],
  ])('rejects %s / %s (%s) without throwing', (start, end) => {
    expect(TaskDateRangeQuerySchema.safeParse({ start, end }).success).toBe(false)
  })

  it.each([
    ['2024-02-26', '2024-03-03', 'leap-day week'],
    ['2024-12-29', '2025-01-04', 'year boundary'],
    ['9999-12-25', '9999-12-31', 'last representable ISO week'],
  ])('accepts %s through %s (%s)', (start, end) => {
    expect(TaskDateRangeQuerySchema.parse({ start, end })).toEqual({ start, end })
  })

  it('rejects a seven-day range that would end beyond the four-digit ISO year range', () => {
    expect(TaskDateRangeQuerySchema.safeParse({
      start: '9999-12-26',
      end: '9999-12-31',
    }).success).toBe(false)
  })
})

describe('Project schemas', () => {
  describe('CreateProjectSchema', () => {
    it('accepts a minimal valid project', () => {
      const result = CreateProjectSchema.parse({ name: 'Test', color: '#E74C3C' })
      expect(result.name).toBe('Test')
      expect(result.color).toBe('#E74C3C')
    })

    it('accepts both 3-digit and 6-digit hex colors', () => {
      expect(() => CreateProjectSchema.parse({ name: 'A', color: '#FFF' })).not.toThrow()
      expect(() => CreateProjectSchema.parse({ name: 'A', color: '#FFFFFF' })).not.toThrow()
    })

    it('rejects missing name', () => {
      expect(() => CreateProjectSchema.parse({ color: '#000' })).toThrow()
    })

    it('rejects empty name', () => {
      expect(() => CreateProjectSchema.parse({ name: '', color: '#000' })).toThrow()
    })

    it('rejects an invalid hex color', () => {
      expect(() => CreateProjectSchema.parse({ name: 'A', color: 'red' })).toThrow()
      expect(() => CreateProjectSchema.parse({ name: 'A', color: '#GG0000' })).toThrow()
    })

    it('rejects a name longer than 100 characters', () => {
      expect(() => CreateProjectSchema.parse({ name: 'a'.repeat(101), color: '#000' })).toThrow()
    })
  })

  describe('UpdateProjectSchema', () => {
    it('accepts an empty update (no fields required)', () => {
      expect(() => UpdateProjectSchema.parse({})).not.toThrow()
    })

    it('accepts partial updates', () => {
      const result = UpdateProjectSchema.parse({ name: 'New' })
      expect(result.name).toBe('New')
    })
  })
})

describe('Task schemas', () => {
  describe('CreateTaskSchema', () => {
    it('accepts a minimal valid task', () => {
      const result = CreateTaskSchema.parse({
        projectId: 'p1',
        title: 'A',
        description: '',
        date: '2024-01-01',
        status: 'active',
        notes: '',
      })
      expect(result.title).toBe('A')
      expect(result.status).toBe('active')
    })

    it('rejects an invalid status', () => {
      expect(() =>
        CreateTaskSchema.parse({
          projectId: 'p1',
          title: 'A',
          description: '',
          date: '2024-01-01',
          status: 'invalid',
          notes: '',
        })
      ).toThrow()
    })

    it('rejects a non-ISO date', () => {
      expect(() =>
        CreateTaskSchema.parse({
          projectId: 'p1',
          title: 'A',
          description: '',
          date: '01-01-2024',
          status: 'active',
          notes: '',
        })
      ).toThrow()
    })

    it('accepts all four valid statuses', () => {
      for (const status of ['active', 'completed', 'skipped', 'cancelled']) {
        expect(() =>
          CreateTaskSchema.parse({
            projectId: 'p1',
            title: 'A',
            description: '',
            date: '2024-01-01',
            status,
            notes: '',
          })
        ).not.toThrow()
      }
    })

    it('accepts "skipped" as a status on UpdateTaskSchema', () => {
      // Mirrors the create-path coverage so a partial update can
      // move a task into the skipped state without round-tripping
      // through the full task body.
      expect(() => UpdateTaskSchema.parse({ status: 'skipped' })).not.toThrow()
    })

    it('rejects a title longer than 500 characters', () => {
      expect(() =>
        CreateTaskSchema.parse({
          projectId: 'p1',
          title: 'a'.repeat(501),
          description: '',
          date: '2024-01-01',
          status: 'active',
          notes: '',
        })
      ).toThrow()
    })
  })

  describe('UpdateTaskSchema', () => {
    it('accepts an empty update', () => {
      expect(() => UpdateTaskSchema.parse({})).not.toThrow()
    })

    it('accepts finite fractional sortOrder updates', () => {
      expect(UpdateTaskSchema.parse({ sortOrder: 1.25 }).sortOrder).toBe(1.25)
    })

    it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
      'rejects non-finite sortOrder value %s', (sortOrder) => {
        expect(() => UpdateTaskSchema.parse({ sortOrder })).toThrow()
      },
    )
  })
})

describe('Property schemas', () => {
  it('accepts a valid property', () => {
    const result = CreatePropertySchema.parse({ name: 'Hours', unit: 'h' })
    expect(result.name).toBe('Hours')
    expect(result.unit).toBe('h')
  })

  it('rejects a missing name', () => {
    expect(() => CreatePropertySchema.parse({ unit: 'h' })).toThrow()
  })

  it('accepts a partial update', () => {
    const result = UpdatePropertySchema.parse({ unit: 'min' })
    expect(result.unit).toBe('min')
  })
})

describe('PropertyValue schemas', () => {
  it('accepts a valid property value', () => {
    const result = CreatePropertyValueSchema.parse({
      propertyId: 'p1',
      date: '2024-01-01',
      value: 5,
    })
    expect(result.value).toBe(5)
  })

  it('accepts zero (the "clear" signal)', () => {
    expect(() =>
      CreatePropertyValueSchema.parse({
        propertyId: 'p1',
        date: '2024-01-01',
        value: 0,
      })
    ).not.toThrow()
  })

  it('accepts negative values', () => {
    // Some planners may use negative values (e.g. corrections).
    // The schema doesn't restrict the sign.
    expect(() =>
      CreatePropertyValueSchema.parse({
        propertyId: 'p1',
        date: '2024-01-01',
        value: -3,
      })
    ).not.toThrow()
  })

  it('rejects a non-ISO date', () => {
    expect(() =>
      CreatePropertyValueSchema.parse({
        propertyId: 'p1',
        date: '2024/01/01',
        value: 5,
      })
    ).toThrow()
  })
})

describe('Note schemas', () => {
  it('accepts a valid day note', () => {
    const result = DayNoteSchema.parse({ date: '2024-01-01', note: 'hi' })
    expect(result.note).toBe('hi')
  })

  it('accepts an empty day note', () => {
    expect(() => DayNoteSchema.parse({ date: '2024-01-01', note: '' })).not.toThrow()
  })

  it('accepts a valid week note', () => {
    const result = WeekNoteSchema.parse({ weekStart: '2024-01-01', note: 'plan' })
    expect(result.note).toBe('plan')
  })

  it('rejects malformed ISO dates in week notes', () => {
    expect(() => WeekNoteSchema.parse({ weekStart: 'not-a-date', note: 'plan' })).toThrow()
  })
})

describe('IdParamSchema', () => {
  it('accepts a non-empty id', () => {
    const result = IdParamSchema.parse({ id: 'abc123' })
    expect(result.id).toBe('abc123')
  })

  it('rejects an empty id', () => {
    expect(() => IdParamSchema.parse({ id: '' })).toThrow()
  })
})

describe('SettingsSchema', () => {
  it('accepts a valid weekStart value', () => {
    const result = SettingsSchema.parse({ weekStart: 1, calendar: 'gregorian' })
    expect(result.weekStart).toBe(1)
    expect(result.calendar).toBe('gregorian')
  })

  it('accepts every numeric day-of-week (0..6)', () => {
    for (let day = 0; day <= 6; day++) {
      const result = SettingsSchema.parse({ weekStart: day, calendar: 'gregorian' })
      expect(result.weekStart).toBe(day)
    }
  })

  it('rejects negative weekStart values', () => {
    expect(() => SettingsSchema.parse({ weekStart: -1, calendar: 'gregorian' })).toThrow()
  })

  it('rejects weekStart values above 6', () => {
    expect(() => SettingsSchema.parse({ weekStart: 7, calendar: 'gregorian' })).toThrow()
  })

  it('rejects non-integer weekStart values', () => {
    expect(() => SettingsSchema.parse({ weekStart: 1.5, calendar: 'gregorian' })).toThrow()
  })

  it('rejects a missing weekStart', () => {
    expect(() => SettingsSchema.parse({ calendar: 'gregorian' })).toThrow()
  })

  it('accepts calendar: "gregorian"', () => {
    const result = SettingsSchema.parse({ weekStart: 6, calendar: 'gregorian' })
    expect(result.calendar).toBe('gregorian')
  })

  it('accepts calendar: "jalali"', () => {
    const result = SettingsSchema.parse({ weekStart: 6, calendar: 'jalali' })
    expect(result.calendar).toBe('jalali')
  })

  it('rejects an out-of-range calendar value', () => {
    expect(() => SettingsSchema.parse({ weekStart: 6, calendar: 'X' })).toThrow()
  })

  it('rejects a missing calendar', () => {
    expect(() => SettingsSchema.parse({ weekStart: 6 })).toThrow()
  })
})
