# PR-scoped repair sessions

A hosted repair session checks out one open PR, tests a candidate, and exports a Git
bundle. The sandbox has no GitHub credentials. A GitHub-hosted job running the default branch's
workflow imports and verifies a same-repository bundle in a fresh bare repository. It uses a short-lived GitHub
App installation token for a fast-forward push to the exact PR branch, then reads the remote SHA
to confirm it. That push starts the ordinary **Test Code** pull-request workflow without manual
Actions approval. The writer does not check out or execute PR files, use PR Git configuration, or
run Git hooks.

## Enable scoped repair

1. Keep `PR_REPAIR_SCOPED_READY=false` while migrating. Let existing repair sessions finish and
   verify this directly in the OpenAI project. Remove access to the old write credentials, including
   the legacy durable session and template. Revoke the obsolete Git push token when no other
   authorized deployment uses it. The workflow no longer attaches a Vault or dispatches to the
   durable session.
2. Create a fresh OpenAI-hosted template that prepares `/workspace/electrify` with Node 26, Git LFS
   3.2 or newer, public assets, and dependencies. Bootstrap from the public repository without a Git
   credential helper or authenticated clone. Give the template no GitHub tokens, SSH or deploy keys,
   Vault attachments, or other repository write access. The agent uses public GitHub endpoints and
   the saved GitHub MCP connector's read-only PR and CI tools where available. The wake runner
   supplies bounded structured evidence from failed Test Code jobs on the exact PR head when logs
   are available. Use the [hosted toolchain setup](#prepare-the-hosted-toolchain) for the locked
   browser, native packages, and renderer smoke test.
3. Set `PR_REPAIR_AGENT_ID` to the saved agent ID and `PR_REPAIR_READ_ONLY_TEMPLATE_ID` to the new
   template ID. Store `OPENAI_API_KEY` only in the default-branch-restricted
   `pr-repair-delivery` environment described below. Move any repository-wide copy there, then remove
   that copy so PR workflows cannot request the key directly. Confirm the key can read the agent and
   read, list, and create sessions. Old template and Vault settings have no effect on this workflow.
4. Create a private GitHub App with webhooks disabled and repository **Contents: Read and write**.
   Install it only on Electrify, and leave existing GitHub branch rules in place. Create the Actions
   environment `pr-repair-delivery` with deployments restricted to the default branch and no required
   reviewers. Set the environment variable `PR_REPAIR_APP_CLIENT_ID` to the App's client ID, and
   store its PEM as the environment secret `PR_REPAIR_APP_PRIVATE_KEY`. Only the trusted writer runs
   with the installation token. [GitHub token behavior](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs)
5. While still paused, run **Wake repair agent** with `delivery_canary` enabled. The isolated GitHub
   Actions job creates a branch under `agent-repair-canary/`, pushes one empty commit through the
   same bundle import and delivery code, and logs the verified remote SHA. It starts no repair
   session. The separate `ping` input only checks the OpenAI API connection.
6. Once the credential-free template and hosted push are verified, set `PR_REPAIR_SCOPED_READY=true`
   to enable repair.

## Authorize a repair

For an eligible PR, the default-branch dispatcher checks the PR author and the actor GitHub
records for the latest update to the source branch. The branch and full commit SHA must match.
Both accounts must be trusted. Todd's account (GitHub user ID `775657`) covers agents using his
credentials. The token-minting step identifies the dedicated delivery App. All other accounts
need maintainer approval.

For any other author or unverified push, a maintainer or admin posts a new PR conversation comment
containing just `/approve-repair <full current head SHA>`. The comment wakes repair for that PR.
The dispatcher checks the comment, its author's current repository role, and the live PR head.
Edited, minimized, or deleted approvals do not count. Each new head needs its own authorization.
A scheduled wake or manual retry uses the same checks; the normal cooldowns and caps still apply.

Fork repairs run in the credential-free sandbox using public data. A validated fork bundle stays
in its repair session for a maintainer to retrieve. Only same-repository heads are push targets.

## Prepare the hosted toolchain

From the default branch, generate a template request pinned to a full trusted commit:

```sh
node scripts/ci/pr-repair-template.js --revision "$REVISION" > repair-template.json
```

The request pins CI's Node version, checks out the public repository at `/workspace/electrify`,
and prepares the locked dependencies, Git LFS assets, Linux Chromium dependencies, and
Playwright headless shell before the first model turn. It checks WebGL2 and the canvas video and
WebRTC data channels used by the browser tests. It shares `PLAYWRIGHT_BROWSERS_PATH` with repair commands. For restricted egress,
pass `--browser-mirror` with an approved HTTPS endpoint serving both locked Chromium and FFmpeg.
Size the environment for a production renderer build and two test workers.

Submit the JSON to `POST /v1/agents/environments/templates` with
`OpenAI-Beta: agents=v1`. Create a disposable environment via `POST /v1/agents/environments`
using the resulting template ID:

```json
{
  "environment": {
    "type": "openai_hosted",
    "environment_template_id": "YOUR_TEMPLATE_ID"
  }
}
```

Check that the disposable environment connects and its setup passes. In a disposable repair
session, verify that the same validation worker attached by the dispatcher returns a terminal
result after its start call exits. Only then switch `PR_REPAIR_READ_ONLY_TEMPLATE_ID`. Repeat
these checks when changing the template or Playwright revision.
[OpenAI hosted environments](https://developers.openai.com/api/docs/guides/agents-api/environments/openai-hosted)

## Validation handoff

Before merging or editing, inspect `/workspace/pr-repair-scope.json` and the
available diagnostics on the clean PR head. Group the numbered items by likely
cause. Include every item once, starting at 1, and identify affected callers and
checks for each group. For example, a failed browser job and its failing focus
test could share this plan in `/tmp/plan.json`.

```json
[
  {
    "items": [1, 2],
    "cause": "Closing the dialog may restore focus before the destination mounts.",
    "callers": "Build dialog opened from the map with a controller or keyboard",
    "checks": "Reproduce Back on TV and Escape on desktop, then verify map focus."
  }
]
```

From the checkout, run `node /workspace/pr-repair-runner.cjs inventory /tmp/plan.json`.
The runner records the plan outside the checkout in `/workspace/pr-repair-inventory.json`.
It checks coverage and the repair snapshot again at validation. The agent still
needs to inspect missing or truncated logs, verify hypotheses and select the
actual test commands. This receipt records planning only and grants no delivery rights.

The agent submits a candidate plan with the exact base and checks to
`/workspace/pr-repair-runner.cjs`. A sandbox worker runs `check:repair` from the PR base's
scripts, unpacked outside the checkout. The candidate's copy of those scripts cannot decide the
result, and the worker publishes it only after that process exits. The run includes prepush
and can reuse valid gate/build evidence via verified resume. Focused browser cases that share a
runner, project and file run together, with every requested case proven on its first attempt.
The agent's programmatic tool loop waits for the worker's terminal JSON without model calls
between status reads. Failures include a bounded excerpt and point to the full sandbox log.

## Checkpoints and retries

- The workflow waits until CI and CodeRabbit settle before dispatch. Session metadata scopes each
  attempt to one repository, PR and full head and base SHAs. The dispatcher reserves a session on
  `refs/heads/agent-repair-state/pr-<PR>` before creating it, and checks recorded receipts directly.
  A different snapshot and a manual `force` both respect a live session or unresolved reservation.
  The limits are two sessions per head and five per PR. A blocked session can use its remaining
  attempt on the same snapshot if its checkpoint names a concrete new diagnostic or fix. The next
  session receives that plan and the prior result.
- For a manual retry scoped to one eligible PR, supply both `retry_pr` and its full current
  `retry_head`. If that PR has reached a cap, it gets one extra attempt, recorded on its dispatch
  state ref. Ordinary wakes keep the same limits, and a retry never interrupts an active session.
- If a reservation outlives the runner, pause dispatch and inspect the state ref and OpenAI audit.
  Only after confirming no session was created and no caller can still create it, advance the state
  ref with a child commit retaining the previous state and setting only `pending` to `null`.
  Never force-update or delete a state ref for an open PR.
- The workflow reads a `validated` checkpoint from its latest recorded session and fetches the
  bundle for that turn. Delivery independently rechecks PR identity, eligibility, head and base,
  Git object integrity, ancestry and Git LFS pointers. It pushes with a lease on the original head.
  Bundles from old sessions with sandbox write access are ineligible for automatic delivery.
- Sessions can export bundles up to 1 MiB that introduce no new Git LFS payloads. Recover an
  oversized or LFS-bearing candidate manually from its original sandbox. A failed or interrupted
  delivery can be retried from `master` with `force` after inspecting the previous run and the
  actual PR head. A retry reuses the bundle while the matching session and PR snapshot remain
  eligible, without spending another model turn.
- Keep the repair sessions and state refs while the PR is open. Set `PR_REPAIR_SCOPED_READY=false`
  to pause dispatch and delivery. A pause leaves existing sessions running until they finish.

## Feedback and follow-through

The default-branch runner checks unresolved inline reviews by CodeRabbit or the repository owner,
then rechecks the head, base, and any active CodeRabbit cooldown before starting a repair. The agent
gets bounded CodeRabbit excerpts and reports the thread IDs fixed by its validated commit. After
verifying that commit on the PR, the runner resolves only the reported CodeRabbit threads from the
original scope whose opening comments and PR head still match. A later wake retries a failed
resolution without pushing again. Requesting a full CodeRabbit review remains manual.

An active repair can cover another PR's identified browser failures when each test, project,
gate and assertion matches and both CI checkouts prove the same live base. A rerun from an older
merge commit still supplies diagnostics and can't defer a repair for the current base. A distinct failure, merge conflict or review
thread still gets its own repair. Where Test Code has already finished on the exact base, the
dispatcher looks up that run once per wake and supplies matching evidence to the investigator.
A later wake can reconsider a deferred PR after the investigation stops, and `force` can bypass
shared-failure deferral while respecting each PR's own reservation.

The read-only follow-through job reports the trusted runner's last verified push for each recent PR. It checks GitHub for that commit's required CI and the PR's actual merge status separately. A sandbox export, attempted delivery, or passing check alone isn't a merge.
