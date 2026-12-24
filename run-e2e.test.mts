import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const wrapper = resolve(import.meta.dirname, 'run-e2e.mts')

type Mode = 'file' | 'grep'

function recordedArgs(mode: Mode, args: string[], separator = true): string[] {
  const temp = mkdtempSync(join(tmpdir(), 'run-e2e-'))
  try {
    const cliDir = join(temp, 'node_modules/@playwright/test')
    mkdirSync(cliDir, { recursive: true })
    writeFileSync(
      join(cliDir, 'package.json'),
      JSON.stringify({ name: '@playwright/test', type: 'module', exports: { './cli': './cli.js' } }),
    )
    writeFileSync(
      join(cliDir, 'cli.js'),
      "import { writeFileSync } from 'node:fs'\nwriteFileSync(process.env.RECORD, JSON.stringify(process.argv.slice(2)))\n",
    )
    copyFileSync(wrapper, join(temp, 'run-e2e.mts'))

    const record = join(temp, 'args.json')
    const result = spawnSync(
      process.execPath,
      [join(temp, 'run-e2e.mts'), mode, ...(separator ? ['--'] : []), ...args],
      { env: { ...process.env, RECORD: record }, encoding: 'utf8' },
    )

    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(readFileSync(record, 'utf8')) as string[]
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

test('forwards a multi-word grep pattern as one argument', () => {
  assert.deepEqual(
    recordedArgs('grep', ['priority menus persist']),
    ['test', '--grep', 'priority menus persist'],
  )
})

test('forwards a spaced file path as one argument', () => {
  assert.deepEqual(
    recordedArgs('file', ['frontend/src/My Components/e2e/flow.e2e.ts']),
    ['test', 'frontend/src/My Components/e2e/flow.e2e.ts'],
  )
})

test('forwards multi-word grep and spaced path without the separator', () => {
  assert.deepEqual(
    recordedArgs('grep', ['priority menus persist'], false),
    ['test', '--grep', 'priority menus persist'],
  )
  assert.deepEqual(
    recordedArgs('file', ['frontend/src/My Components/e2e/flow.e2e.ts'], false),
    ['test', 'frontend/src/My Components/e2e/flow.e2e.ts'],
  )
})