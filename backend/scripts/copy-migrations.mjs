import { cp } from 'node:fs/promises'

// TypeScript does not emit SQL or Drizzle metadata needed by the runtime migrator.
await cp(
  new URL('../src/db/migrations/', import.meta.url),
  new URL('../dist/db/migrations/', import.meta.url),
  { recursive: true },
)
