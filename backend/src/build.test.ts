import { execFileSync, execSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const backendRoot = fileURLToPath(new URL('../', import.meta.url))

describe('backend build migration artifacts', () => {
  it('packages current SQL and metadata and migrates a fresh database from the built entry point', () => {
    const directory = mkdtempSync(join(tmpdir(), 'planner-build-'))
    try {
      // A clean directory prevents stale local dist files from hiding missing assets.
      for (const path of ['src', 'tsconfig.json', 'package.json', 'scripts']) {
        const source = resolve(backendRoot, path)
        if (existsSync(source)) cpSync(source, join(directory, path), { recursive: true })
      }
      symlinkSync(resolve(backendRoot, 'node_modules'), join(directory, 'node_modules'), 'junction')
      const manifest: unknown = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
      if (typeof manifest !== 'object' || manifest === null || !('scripts' in manifest)) throw new Error('Missing build script')
      const scripts = manifest.scripts
      if (typeof scripts !== 'object' || scripts === null || !('build' in scripts) || typeof scripts.build !== 'string') throw new Error('Missing build script')
      execSync(scripts.build, {
        cwd: directory,
        env: { ...process.env, PATH: `${resolve(backendRoot, 'node_modules/.bin')}${delimiter}${process.env.PATH ?? ''}` },
        timeout: 90_000,
        stdio: 'pipe',
      })
      const sourceMigrations = join(directory, 'src/db/migrations')
      const builtMigrations = join(directory, 'dist/db/migrations')
      const assets = [...readdirSync(sourceMigrations).filter(name => name.endsWith('.sql')), 'meta/_journal.json']
      for (const asset of assets) {
        expect(readFileSync(join(builtMigrations, asset), 'utf8')).toBe(readFileSync(join(sourceMigrations, asset), 'utf8'))
      }
      const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
        import { openDb } from './dist/db/client.js';
        import { runMigrations } from './dist/db/migrate.js';
        const db = openDb(':memory:');
        try {
          runMigrations(db);
          console.log(JSON.stringify(db.$client.prepare("SELECT name FROM pragma_table_info('tasks') WHERE name = 'sort_order'").get()));
        } finally { db.$client.close(); }
      `], { cwd: directory, timeout: 10_000, encoding: 'utf8' })
      const column: unknown = JSON.parse(output)
      expect(column).toEqual({ name: 'sort_order' })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }, 120_000)
})
