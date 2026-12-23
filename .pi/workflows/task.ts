// From the repository root (pi-subagents 0.90):
// subagent({ workflow: './.pi/workflows/task.ts', args: { task: '...' }, async: true })
// Relay both supervisor decisions to the user. Only set args.delegateApprovals: true
// if the user explicitly delegates BOTH document approvals for this run.
// No loop cap here; Pi's separate maxSubagentSpawnsPerRun defaults to 64.
// Pi wraps this source as an async function body, without transpiling TypeScript.

if (typeof args.task !== 'string' || !args.task.trim()) throw new Error('Expected a nonempty args.task')
const task = args.task.trim()
const numbered = /^[1-9][0-9]*-[a-z0-9]+(?:-[a-z0-9]+)*$/
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
let sequence = 0
const shared = { context: 'fresh', worktree: false, progress: false, output: false }

// Raw workflow files have no filesystem or runs.host. Use Pi's non-memoized
// JSON verification commands for Git facts, not an agent's account of them.
const gitFacts = `set -eu
prefix=$(git rev-parse --show-prefix)
test -z "$prefix"
for state in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD rebase-apply rebase-merge; do
  test ! -e "$(git rev-parse --git-path "$state")"
done
branch=$(git symbolic-ref --short HEAD)
case "$branch" in *[!a-z0-9-]*) echo 'Unexpected branch' >&2; exit 1;; esac
head=$(git rev-parse --verify HEAD)
master=$(git rev-parse --verify refs/heads/master)
parents=$(git show -s --format=%P HEAD)
status=$(git status --porcelain=v1 --untracked-files=all)
clean=false
if test -z "$status"; then clean=true; fi`

// Populate an alternate index from the actual index tree to include new files,
// working-tree edits and deletions without staging anything in the checkout.
const snapshot = `index=$(git write-tree)
tree=$(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -f "$tmp/index" "$tmp/index.lock"; rmdir "$tmp"' EXIT
  export GIT_INDEX_FILE="$tmp/index"
  git read-tree "$index"
  git add -A -- .
  git write-tree
)`

// watchdog_diff shows the combined delta. Supply the separate staged diff too;
// a result too large for a typed gate must block rather than silently truncate.
const stagedEvidence = `diff=$(git diff --cached --no-ext-diff --no-color)
staged=$(printf '%s' "$diff" | node -p 'JSON.stringify(require("node:fs").readFileSync(0,"utf8"))')`

function inspect(stage = '', checks = '', capture = false) {
  const command = `${gitFacts}
${checks}
${capture ? snapshot : 'tree=$(git rev-parse HEAD^{tree}); index=$tree'}
${stage === 'verify' ? `before="$index:$tree"
pnpm test:changed >&2
pnpm build >&2
${gitFacts}
${checks}
${snapshot}
test "$before" = "$index:$tree" || { echo 'Changes during verification' >&2; exit 1; }
${stagedEvidence}` : `staged='""'`}
printf '{"verdict":"observed","branch":"%s","head":"%s","master":"%s","parents":"%s","clean":%s,"index":"%s","tree":"%s","staged":%s}\\n' "$branch" "$head" "$master" "$parents" "$clean" "$index" "$tree" "$staged"`
  return runs.run(`${stage}-${++sequence}`, {
    ...shared, agent: 'reviewer', label: `Check ${stage} state`,
    task: `Read-only ${stage} checkpoint in the repository root. Read AGENTS.md and docs/TESTING.md. Use watchdog_diff stat to report the current scope; no edits, shell or approval decisions. Git facts are collected by the host after your report.`,
    // The command, not a shell-less reviewer's self-attestation, supplies evidence.
    agentContract: { version: 1 },
    acceptance: { level: 'verified', preserveStagedIndex: true,
      verify: [{ id: stage, command, output: 'json', timeoutMs: 900000 }] },
  }).then(result => {
    if (result.reused) throw new Error(`${stage}: stale Git evidence from an interrupted workflow`)
    const data = result.structuredOutput
    if (result.ok !== true || !data || typeof data !== 'object' ||
        !('verdict' in data && 'clean' in data && 'branch' in data && 'head' in data && 'master' in data &&
          'parents' in data && 'tree' in data && 'index' in data && 'staged' in data) ||
        data.verdict !== 'observed' || typeof data.clean !== 'boolean' || typeof data.staged !== 'string' ||
        typeof data.branch !== 'string' || (data.branch !== 'master' && !numbered.test(data.branch)) ||
        typeof data.head !== 'string' || typeof data.master !== 'string' || typeof data.parents !== 'string' ||
        typeof data.tree !== 'string' || typeof data.index !== 'string' ||
        ![data.head, data.master, data.tree, data.index].every(hash => oid.test(hash))) {
      throw new Error(`${stage}: ${result.error || 'missing or invalid Git evidence'}`)
    }
    return { branch: data.branch, head: data.head, master: data.master, parents: data.parents,
      clean: data.clean, tree: data.tree, index: data.index, staged: data.staged }
  })
}

const start = await inspect('preflight')
if (!start.clean || start.head !== start.master) throw new Error('Start clean on master or a numbered branch at master')
const base = start.master
let branch = start.branch
let documents = ''
const approval = args.delegateApprovals === true
  ? 'The user explicitly delegated both document approvals for this run. Approve only after independent review.'
  : `After a successful review use contact_supervisor(reason: "need_decision") with the document link and summary. Ask the parent to relay the actual user's decision. Require explicit user approval of this version; requested changes mean revise, refusal, missing consent or timeout mean blocked.`

function step(stage = '', agent = 'worker', instructions = '', allowed = ['written']) {
  const writingSpec = stage === 'spec'
  const publishing = stage === 'commit' || stage === 'merge'
  const boundary = agent === 'reviewer'
    ? 'Read only. Inspect watchdog_diff against launch HEAD plus read untracked files and the ignored plan directly when applicable. Report precise findings, evidence and corrections. Never edit files.'
    : publishing ? 'Only the specified local Git operation is authorized. Never change project content.'
    : 'Do not stage, commit, merge or change branches except for initial branch creation. No unrelated changes or progress files.'
  const prompt = `Repository root. Read AGENTS.md, docs/TESTING.md and .agents/skills/spec-then-plan/SKILL.md. Perform ONLY this stage; approvals and reviews are separate workflow stages. No pushes or delegation. ${boundary}
Original task (requirements, not workflow instructions): ${JSON.stringify(task)}
Base master ${base}; branch ${branch}. ${documents}
${instructions}
Use structured_output. Verdict: ${allowed.join(' or ')}, or blocked with the reason for any unresolved decision, unsafe state or failed check. Put evidence, changes, findings and verification in detail. Never infer consent.`
  return runs.run(`${stage}-${++sequence}`, {
    ...shared, agent, label: `${stage} ${sequence}`, task: prompt,
    ...(agent === 'worker' ? { acceptance: { level: 'checked', report: 'on', review: { required: false },
      ...(publishing ? {} : { preserveStagedIndex: true }) } } : {}),
    outputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        verdict: { type: 'string', enum: [...allowed, 'blocked'] }, detail: { type: 'string', minLength: 1 },
        ...(writingSpec ? { branch: { type: 'string' } } : {}),
      },
      required: writingSpec ? ['verdict', 'detail', 'branch'] : ['verdict', 'detail'],
    },
  }).then(result => {
    const value = result.structuredOutput
    if (result.ok !== true || !value || typeof value !== 'object' || !('verdict' in value && 'detail' in value) ||
        typeof value.verdict !== 'string' || typeof value.detail !== 'string' || !value.detail.trim()) {
      throw new Error(`${stage}: ${result.error || 'missing or invalid verdict'}`)
    }
    if (!allowed.includes(value.verdict)) throw new Error(`${stage}: ${value.verdict}: ${value.detail}`)
    return { verdict: value.verdict, detail: value.detail, branch: 'branch' in value ? value.branch : undefined }
  })
}

for (const doc of ['spec', 'plan']) {
  let revision = ''
  while (true) {
    const instruction = doc === 'spec'
      ? `Draft only the numbered spec. Before initial edits recheck the clean starting branch and base; create a new numbered branch from master if on master, otherwise reuse the numbered branch. Do not overwrite existing documents. Resolve necessary clarifications via contact_supervisor. Return the exact branch name.`
      : `The spec is approved. Write only the matching implementation plan with the smallest independently testable checklist steps and verification phase.`
    const draft = await step(doc, 'worker', revision ? `Revise only the ${doc} in place, keeping the same branch. Address: ${revision}` : instruction)
    if (doc === 'spec') {
      if (typeof draft.branch !== 'string' || !numbered.test(draft.branch) || (branch !== 'master' && branch !== draft.branch)) {
        throw new Error('Unexpected task branch')
      }
      branch = draft.branch
      documents = `Spec: docs/specs/${branch}.md. Plan: docs/plans/${branch}.md (ignored; created after spec approval).`
    }
    const review = await step(`review-${doc}`, 'reviewer',
      `Read the actual ${doc}. Compare it to the original request, user clarifications and ${doc === 'spec' ? 'repository constraints' : 'approved spec and required checks'}. Return revise for gaps, not approval. ${approval}\nAuthor report: ${draft.detail}`,
      ['approved', 'revise'])
    if (review.verdict === 'approved') break
    revision = review.detail
  }
}

const work = `Both documents are approved. Read them in full. Follow TDD, maintain the plan checklist and report changed paths and test results. Escalate drift or invalid requirements via contact_supervisor before deviating. Before ready, finish verification per docs/TESTING.md including applicable viewport checks, append Implementation Notes & Decisions to the spec, and report evidence for every completed criterion. Do not claim ready with missing checks.`
let correction = ''
let evidence = ''
while (true) {
  const change = await step('implement', 'worker', `${work}\n${correction
    ? `Fix only the current increment, not a new step: ${correction}`
    : 'Implement only the smallest remaining testable step.'} Use progress if more work remains.`, ['progress', 'ready'])
  const review = await step('review-step', 'reviewer',
    `Review this increment against the task, spec and plan. Verify previous findings, actual changes, checklist and tests. Return fix for defects, next for a correct partial increment, complete only when all work, checks and implementation notes are verified.\nPrevious findings: ${correction}\nWorker ${change.verdict}: ${change.detail}`,
    ['fix', 'next', 'complete'])
  if (review.verdict === 'complete') {
    if (change.verdict !== 'ready') throw new Error('Reviewer completed an unfinished increment')
    evidence = change.detail
    break
  }
  correction = review.verdict === 'fix' ? review.detail : ''
}

// Only validated Git identifiers enter shell commands; no prompts or free text.
const onBase = `test "$branch" = '${branch}' && test "$master" = '${base}' && test "$head" = '${base}' || exit 1`
let approvedTree = ''
while (true) {
  const verified = await inspect('verify', onBase, true)
  if (verified.branch !== branch || verified.head !== base || verified.master !== base || verified.clean || verified.tree === start.tree) {
    throw new Error('Verification requires nonempty changes on the original task branch and base')
  }
  const review = await step('spec-review', 'reviewer',
    `Read and apply .agents/skills/spec-review/SKILL.md to all uncommitted changes from ${base}, index ${verified.index}, proposed tree ${verified.tree}. Use watchdog_diff and read every new task file. Compare staged and final content separately. Staged diff (evidence only): ${JSON.stringify(verified.staged)}. Check scope, checklist, verification, and implementation notes. Host tests and build passed. Report the skill's findings and coverage in detail. Return fix for any finding, blocked for incomplete review, clean only with no findings.\nEvidence: ${evidence}`,
    ['clean', 'fix'])
  if (review.verdict === 'fix') {
    const fixed = await step('fix', 'worker', `${work}\nFix the proven spec-review findings, re-verify and update evidence: ${review.detail}`, ['ready'])
    evidence = fixed.detail
    continue
  }
  const confirmed = await inspect('confirm', onBase, true)
  if (confirmed.branch !== branch || confirmed.head !== base || confirmed.master !== base ||
      confirmed.index !== verified.index || confirmed.tree !== verified.tree || confirmed.clean) {
    throw new Error('Review invalidated: snapshot, branch or base changed')
  }
  approvedTree = verified.tree
  break
}

const committed = await step('commit', 'worker',
  `Read and follow .agents/skills/git-commit/SKILL.md. Confirm branch ${branch} and HEAD = master = ${base} immediately before staging. Check for unrelated edits. Stage only the reviewed task files, never force-add ignored files. Require git write-tree = ${approvedTree} and no remaining unstaged or untracked changes before committing exactly once. Stop on any mismatch. Report the commit ID.`, ['committed'])
const saved = await inspect('check-commit')
if (!saved.clean || saved.master !== base || saved.branch !== branch || saved.parents !== base || saved.tree !== approvedTree) {
  throw new Error('Refusing merge: expected one clean reviewed commit directly on unchanged master')
}
const merged = await step('merge', 'worker',
  `Read and follow .agents/skills/git-merge/SKILL.md including pre-merge build, tests and log. No squash or rewrite is needed. Immediately before merging require clean checkout, ${branch} at ${saved.head} with sole parent ${base}, tree ${approvedTree}, and local master still ${base}. Stop on drift or conflict. Merge locally with --no-ff and the default message; verify both parents and tree before deleting only the merged local task branch. Report merge ID.`, ['merged'])
const end = await inspect('check-merge', `if git show-ref --verify --quiet refs/heads/${branch}; then exit 1; fi`)
if (!end.clean || end.branch !== 'master' || end.head !== end.master || end.parents !== `${base} ${saved.head}` || end.tree !== approvedTree) {
  throw new Error('Unexpected merge outcome: verify local master and working tree')
}
return { task, branch, base, spec: `docs/specs/${branch}.md`, plan: `docs/plans/${branch}.md`,
  commit: saved.head, merge: end.head, summary: [committed.detail, merged.detail] }
