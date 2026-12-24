import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const resolveFrom = createRequire(import.meta.url)

const mode = process.argv[2]
if (mode !== 'file' && mode !== 'grep') {
  console.error('Usage: node run-e2e.mts <file|grep> [--] [args...]')
  process.exit(2)
}

const rawArgs = process.argv.slice(3)
// pnpm forwards a leading `--` to Playwright, which treats it as an
// end-of-options marker; remove it before forwarding the real arguments.
const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs
const playwrightArgs = mode === 'grep' ? ['--grep', ...args] : args

// Invoke Playwright's CLI directly so every argument stays one argv entry.
// Going through pnpm/cmd.exe would re-parse the command line and split
// multi-word patterns or paths containing spaces on Windows.
const cli = resolveFrom.resolve('@playwright/test/cli')

const result = spawnSync(process.execPath, [cli, 'test', ...playwrightArgs], {
  stdio: 'inherit',
})

if (result.error) {
  console.error(result.error.message)
  process.exit(1)
}

process.exit(result.status ?? 1)