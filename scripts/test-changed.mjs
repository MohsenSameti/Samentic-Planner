#!/usr/bin/env node
/**
 * Run only the Vitest files affected by uncommitted changes.
 *
 * Usage:
 *   node scripts/test-changed.mjs [--list] [--base <git-ref>] [--files <path,path>]
 *
 * How it selects tests:
 *   1. Changed files come from `git diff --name-only <base>` plus untracked files
 *      (or from `--files` for debugging).
 *   2. Each changed test file is selected directly.
 *   3. A changed source file selects its colocated test, fixture tests whose
 *      name starts with the source name, and every test that reaches the source
 *      through the relative-import graph (transitively). The graph covers both
 *      sides, so a backend file imported by a frontend test selects that test.
 *   4. A deleted source file selects the whole suite for its side, because the
 *      import graph cannot link importers to a file that no longer exists.
 *   5. Frontend source changes also select the source-wide guard specs that read
 *      `.vue`/`.css` files with a glob (style, touch targets, opacity, timers).
 *   6. A file read by a test through `readFileSync` (root-relative or relative
 *      path) is linked like an import, so editing it selects that test.
 *   7. Backend packaging changes select the slow build artefact test.
 *   8. Test infrastructure changes select the whole suite for that side.
 *   9. Root test configuration changes select both suites in full.
 *  10. Docs-only or empty changes select nothing and exit 0.
 *
 * Playwright `.e2e.ts` files are never selected. Run `pnpm test:e2e` explicitly.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const args = process.argv.slice(2)
let base = 'HEAD'
let listOnly = false
let manualFiles = null
for (let i = 0; i < args.length; i++) {
  // pnpm forwards a literal `--`; ignore it so both forms work.
  if (args[i] === '--') continue
  if (args[i] === '--list') listOnly = true
  else if (args[i] === '--base') base = args[++i] ?? 'HEAD'
  else if (args[i] === '--files') {
    manualFiles = (args[++i] ?? '').split(',').map(f => posix.normalize(f.trim())).filter(Boolean)
  } else {
    console.error(`Unknown argument: ${args[i]}`)
    process.exit(2)
  }
}

function git(gitArgs) {
  const result = spawnSync('git', ['-C', root, ...gitArgs], { encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`git ${gitArgs.join(' ')} failed: ${result.stderr.trim()}`)
  }
  return result.stdout.split('\n').map(line => line.trim()).filter(Boolean)
}

function changedFiles() {
  if (manualFiles) return manualFiles
  const tracked = git(['diff', '--name-only', '--diff-filter=ACMRDT', base])
  const untracked = git(['ls-files', '--others', '--exclude-standard'])
  return [...new Set([...tracked, ...untracked])].map(f => posix.normalize(f))
}

function walk(directory, extensions) {
  const out = []
  const visit = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'coverage') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) visit(full)
      else if (extensions.some(ext => entry.name.endsWith(ext))) {
        out.push(relative(root, full).split('\\').join('/'))
      }
    }
  }
  visit(directory)
  return out
}

const IMPORT_PATTERNS = [
  /\bfrom\s*['"](\.[^'"]+)['"]/g,
  /\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g,
  /\bimport\s+['"](\.[^'"]+)['"]/g,
  /\bnew\s+URL\s*\(\s*['"](\.[^'"]+)['"]/g,
]

function resolveImport(fromFile, spec) {
  const baseDir = dirname(join(root, fromFile))
  const target = resolve(baseDir, spec)
  const candidates = []
  if (/\.[a-z0-9]+$/i.test(target)) {
    candidates.push(target)
    if (target.endsWith('.js')) candidates.push(target.slice(0, -3) + '.ts')
    if (target.endsWith('.js')) candidates.push(target.slice(0, -3) + '.vue')
  } else {
    candidates.push(target + '.ts', target + '.vue', join(target, 'index.ts'), join(target, 'index.vue'))
  }
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    try {
      if (statSync(candidate).isFile()) return relative(root, candidate).split('\\').join('/')
    } catch {
      // Ignore races or permission errors while probing candidates.
    }
  }
  return null
}

// Some tests read a source file by path instead of importing it. These patterns
// recover those edges so the file still selects the test that asserts on it.
const READ_PATTERNS = [
  // resolve(process.cwd(), 'src/App.vue') — path from the side's working directory.
  { pattern: /\bresolve\s*\(\s*process\.cwd\(\)\s*,\s*['"]([^'"]+)['"]\s*\)/g, from: 'cwd' },
  // A relative path literal such as read('../../style.css').
  { pattern: /['"](\.\.?\/[^'"]+\.(?:ts|vue|css))['"]/g, from: 'file' },
]

function resolveReadTarget(fromFile, spec, from) {
  const start = from === 'cwd'
    ? join(root, fromFile.startsWith('backend/') ? 'backend' : 'frontend')
    : dirname(join(root, fromFile))
  const target = resolve(start, spec)
  try {
    if (existsSync(target) && statSync(target).isFile()) {
      return relative(root, target).split('\\').join('/')
    }
  } catch {
    // Ignore races or permission errors while probing the target.
  }
  return null
}

function buildGraph(files) {
  const importers = new Map()
  const addEdge = (target, importer) => {
    if (!target) return
    if (!importers.has(target)) importers.set(target, new Set())
    importers.get(target).add(importer)
  }
  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8')
    for (const pattern of IMPORT_PATTERNS) {
      pattern.lastIndex = 0
      for (const match of source.matchAll(pattern)) {
        addEdge(resolveImport(file, match[1]), file)
      }
    }
    if (!/\.(test|spec)\.ts$/.test(file)) continue
    for (const { pattern, from } of READ_PATTERNS) {
      pattern.lastIndex = 0
      for (const match of source.matchAll(pattern)) {
        addEdge(resolveReadTarget(file, match[1], from), file)
      }
    }
  }
  return importers
}

function reachableTests(startFiles, importers, testSet) {
  const seen = new Set(startFiles)
  const queue = [...startFiles]
  const selected = new Set()
  while (queue.length > 0) {
    const current = queue.pop()
    if (testSet.has(current)) selected.add(current)
    for (const importer of importers.get(current) ?? []) {
      if (seen.has(importer)) continue
      seen.add(importer)
      queue.push(importer)
    }
  }
  return [...selected]
}

function stemOf(file) {
  return file.replace(/\.(test|spec|fixture)\.(ts|vue)$/, '').replace(/\.(ts|vue)$/, '')
}

const SIDES = [
  {
    name: 'backend',
    cwd: join(root, 'backend'),
    scan: () => walk(join(root, 'backend/src'), ['.ts']),
    isTest: file => /^backend\/src\/.*\.test\.ts$/.test(file),
    testFiles: files => files.filter(file => /^backend\/src\/.*\.test\.ts$/.test(file)),
    colocated: file => {
      const stem = file.replace(/\.ts$/, '')
      return [`${stem}.test.ts`]
    },
    fixtures: ['backend/src/recurrence-contention.fixture.ts', 'backend/src/recurrence-sources.fixture.ts'],
    infra: [
      /^backend\/vitest\.config\.ts$/,
      /^backend\/tsconfig\.json$/,
      /^backend\/package\.json$/,
      /^backend\/src\/index\.ts$/,
      /^backend\/src\/db\/schema\.ts$/,
      /^backend\/src\/db\/migrations\//,
    ],
    guardsFor: () => [],
    extrasFor: changed => {
      const extras = []
      const buildInputs = changed.some(file =>
        /^backend\/(package\.json|tsconfig\.json|scripts\/)/.test(file) ||
        /^backend\/src\/build\.test\.ts$/.test(file) ||
        /^backend\/src\/db\/migrate\.ts$/.test(file) ||
        /^backend\/src\/db\/migrations\//.test(file)
      )
      if (buildInputs) extras.push('backend/src/build.test.ts')
      return extras
    },
  },
  {
    name: 'frontend',
    cwd: join(root, 'frontend'),
    scan: () => walk(join(root, 'frontend/src'), ['.ts', '.vue']),
    isTest: file => /^frontend\/src\/.*\.(test|spec)\.ts$/.test(file),
    testFiles: files => files.filter(file => /^frontend\/src\/.*\.(test|spec)\.ts$/.test(file)),
    colocated: file => {
      const stem = file.replace(/\.(ts|vue)$/, '')
      return [`${stem}.spec.ts`, `${stem}.test.ts`]
    },
    fixtures: [],
    infra: [
      /^frontend\/vitest\.config\.ts$/,
      /^frontend\/vite\.config\.ts$/,
      /^frontend\/tsconfig\.json$/,
      /^frontend\/package\.json$/,
      /^frontend\/src\/main\.ts$/,
      /^frontend\/src\/test\//,
      /^frontend\/src\/composables\/test-utils\.ts$/,
    ],
    guardsFor: changed => {
      const guards = []
      const styleChanged = changed.some(file => /\.(vue|css)$/.test(file))
      const codeChanged = changed.some(file => /\.(vue|ts)$/.test(file))
      if (styleChanged) {
        guards.push(
          'frontend/src/style.spec.ts',
          'frontend/src/composables/touch-targets.spec.ts',
          'frontend/src/composables/no-state-opacity.spec.ts',
        )
      }
      if (codeChanged) guards.push('frontend/src/composables/no-setInterval.spec.ts')
      return guards
    },
    extrasFor: () => [],
  },
]

function selectForSide(side, changed, graph, allFiles, allTests) {
  const tests = new Set(side.testFiles(allFiles))
  const sideChanged = changed.filter(file => file.startsWith(`${side.name}/`))
  if (sideChanged.length === 0) return { tests: [], full: false }

  if (sideChanged.some(file => side.infra.some(pattern => pattern.test(file)))) {
    return { tests: [...tests].sort(), full: true }
  }

  const selected = new Set()
  const sourceChanged = []

  for (const file of sideChanged) {
    if (side.isTest(file)) {
      if (allTests.has(file)) selected.add(file)
      continue
    }
    if (file.endsWith('.e2e.ts')) continue
    const isSource = file.startsWith(`${side.name}/src/`) &&
      !file.endsWith('.d.ts') &&
      (/\.(ts|vue)$/.test(file) || /\.css$/.test(file))
    if (!isSource) continue
    if (!existsSync(join(root, file))) {
      return { tests: [...tests].sort(), full: true }
    }
    sourceChanged.push(file)

    for (const candidate of side.colocated(file)) {
      if (tests.has(candidate)) selected.add(candidate)
    }
    for (const testFile of tests) {
      const fileStem = stemOf(file)
      const testStem = stemOf(testFile)
      if (fileStem === testStem || fileStem.startsWith(`${testStem}.`) || fileStem.startsWith(`${testStem}-`)) {
        selected.add(testFile)
      }
    }
    for (const testFile of reachableTests([file], graph, allTests)) selected.add(testFile)
  }

  for (const extra of side.extrasFor(sideChanged)) {
    if (tests.has(extra)) selected.add(extra)
  }
  for (const guard of side.guardsFor(sourceChanged)) {
    if (tests.has(guard)) selected.add(guard)
  }

  return { tests: [...selected].sort(), full: false }
}

// Root test configuration feeds both suites, so a change there runs both in full.
const ROOT_INFRA = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
]

const changed = changedFiles()
const knownChanged = changed.filter(file => /^(backend|frontend)\//.test(file))
const rootInfraChanged = changed.some(file => ROOT_INFRA.some(pattern => pattern.test(file)))

if (knownChanged.length === 0 && !rootInfraChanged) {
  console.log('test:changed — no backend/frontend changes; no tests to run.')
  process.exit(0)
}
if (rootInfraChanged) {
  console.log('test:changed — root test configuration changed; running both suites in full.')
}

const allFiles = [...new Set(SIDES.flatMap(side => side.scan()))]
const allTests = new Set(SIDES.flatMap(side => side.testFiles(allFiles)))
const graph = buildGraph(allFiles)

const selectedBySide = new Map(SIDES.map(side => [side.name, new Set()]))
const fullSides = new Set()
for (const side of SIDES) {
  const selection = rootInfraChanged
    ? { tests: side.testFiles(allFiles).sort(), full: true }
    : selectForSide(side, knownChanged, graph, allFiles, allTests)
  if (selection.full) fullSides.add(side.name)
  for (const testFile of selection.tests) {
    const owner = SIDES.find(other => other.isTest(testFile))
    if (owner) selectedBySide.get(owner.name).add(testFile)
  }
}

let anyListed = false
const runs = []

for (const side of SIDES) {
  const tests = [...selectedBySide.get(side.name)].sort()
  if (tests.length === 0) continue
  const full = fullSides.has(side.name)
  anyListed = true
  console.log(`test:changed — ${side.name}: ${tests.length}${full ? ' (all)' : ''} file(s)`)
  for (const testFile of tests) console.log(`  ${testFile}`)
  runs.push({ side, selection: { tests, full } })
}

if (!anyListed) {
  console.log('test:changed — no affected test files.')
  process.exit(0)
}
if (listOnly) process.exit(0)

for (const { side, selection } of runs) {
  const vitest = join(side.cwd, 'node_modules/vitest/vitest.mjs')
  if (!existsSync(vitest)) {
    console.error(`Cannot find Vitest at ${vitest}. Install dependencies first.`)
    process.exit(1)
  }
  const relativeTests = selection.tests.map(file => posix.relative(`${side.name}/`, file))
  console.log(`\ntest:changed — running ${side.name} Vitest (${relativeTests.length} file(s))`)
  const result = spawnSync(process.execPath, [vitest, 'run', ...relativeTests], {
    cwd: side.cwd,
    stdio: 'inherit',
  })
  if (result.status !== 0) process.exit(result.status ?? 1)
}
