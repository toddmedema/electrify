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

The runner makes up to three attempts to read a pull request on a 502, 503 or 504. If they still fail, or
GitHub asks for a longer wait, a scheduled wake logs a `deferred until the next wake` warning and
leaves only that PR for the next pass. A manual retry or `force` run fails visibly instead.
A deferred read never starts a session or spends an attempt, and a delivery read that fails before
the push restores the previous delivery claim. A separate guard blocks automatic delivery
of that session until the runner confirms the restoration and releases the guard. If either
write is unconfirmed, inspect the run and PR head before using `force` to retry a blocked delivery.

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
The dispatcher explicitly requests a Large container (4 vCPU, 16 GB RAM) while keeping the
read-only template's setup and network policy. On a sufficiently sized hosted container, only the
sequential TypeScript compiler child processes receive an 8 GiB heap limit unless an explicit
heap limit is already configured. This leaves memory available for the other checks and workers.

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

The agent submits a candidate plan with the exact base and checks to
`/workspace/pr-repair-runner.cjs`. A sandbox worker runs `check:repair` from the PR base's
scripts, unpacked outside the checkout. The candidate's copy of those scripts cannot decide the
result, and the worker publishes it only after that process exits. The sealed manifest selects
the gate commands; those commands read the installed toolchain, test cases and build inputs from
the candidate checkout. Dependencies must match the candidate lockfile. The run includes prepush
and can reuse valid gate/build evidence only with the matching sealed manifest and inputs. Focused browser cases that share a
runner, project and file run together, with every requested case proven on its first attempt.
A confirmed bug requires the same failing assertion on the broken revision and a passing case
on the fix (with a proof receipt where supported). Select the owning Jest/simulation suites,
exact browser projects and affected callers; include specific build, tooling or performance gates
when they address the failure. Prepush, types, lint and formatting remain mandatory.
The hosted validator rejects `--full`, `--simulation` and broad `tests`, `simulations`, `browser`,
`multiplayer` and `steam-input` gates. The normal local CLI still accepts these options.
After delivery, GitHub runs the unchanged required full suite in parallel on the new head.
A passed focused result permits a candidate delivery, not a merge or a claim that hosted CI passed.
The agent's programmatic tool loop waits for the worker's terminal JSON without model calls
between status reads. Failures include a bounded excerpt and point to the full sandbox log.

## Checkpoints and retries

- The workflow waits until CI and CodeRabbit settle before dispatch. A scheduled wake every ten
  minutes collects completed sessions and covers missed events; GitHub can delay scheduled jobs.
  A scheduled wake does not itself spend a repair attempt. Session metadata scopes each
  attempt to one repository, PR and full head and base SHAs. The dispatcher reserves a session on
  `refs/heads/agent-repair-state/pr-<PR>` before creating it, and checks recorded receipts directly.
  A different snapshot and a manual `force` both respect a live session or unresolved reservation.
  The limits are two sessions per head and five per PR. A blocked session can use its remaining
  attempt on the same snapshot if its checkpoint names a concrete new diagnostic or fix. The next
  session receives that plan and the prior result.
  A supervisor timeout can get one bounded retry on the same head and base if every old child
  stopped. A missing toolchain or pending cleanup prevents automatic retries of that snapshot.
  A changed set of failed checks creates a different snapshot, which remains eligible under the
  existing authorization and attempt limits.
  The wake summary reports blocked, stale, failed and missing-checkpoint outcomes separately from
  a verified push, with the session's short reason for a blocked or skipped result. An aged but unconfirmed session stays locked rather than creating a second writer.
  An unvalidated patch may be retained as `pr-repair.candidate.bundle` for manual review. The writer
  accepts only `pr-repair.bundle` from a matching `validated` turn; neither a retained patch nor a
  successful wake proves delivery.
- For a manual retry scoped to one eligible PR, supply both `retry_pr` and its full current
  `retry_head`. If that PR has reached a cap, it gets one extra attempt, recorded on its dispatch
  state ref. Ordinary wakes keep the same limits, and a retry never interrupts an active session.
- If a reservation outlives the runner, pause dispatch and inspect the state ref and OpenAI audit.
  Only after confirming no session was created and no caller can still create it, advance the state
  ref with a child commit retaining the previous state and setting only `pending` to `null`.
  Never force-update or delete a state ref for an open PR.
- The workflow reads a `validated` checkpoint from its latest recorded session and fetches the
  bundle for that turn. Delivery independently rechecks PR identity, eligibility and head, that the
  base branch still contains the base the session was given, Git object integrity, ancestry and Git
  LFS pointers. It pushes with a lease on the original head. A base branch that only advanced
  doesn't discard the candidate: Test Code checks the delivered head against the newer base.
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

### Independent acceptance after delivery

The same wake passes its full digest to the dispatcher alongside ordinary repairs. A settled,
authorized, same-repository PR with a verified delivery on its current branch gets a separate
credential-free review when required CI is green. The reader checks the live base ref, the exact
head's required Test Code aggregate, other required checks and CodeRabbit cooldown. A cancelled
optional job doesn't fail that gate. For a newer head, the last delivery must still appear among
the PR's latest 100 commits. If it doesn't, inspect the branch history manually.

A confirmed push and a durable receipt are separate writes. If confirmation or the receipt
write fails, inspect the runner log, state ref and branch history before retrying. A matching
SHA alone cannot establish who published the candidate. A missing receipt can prevent review.
The dispatcher does not adopt an unverified delivery or automatically replay an attempted push.

The reviewer compares the original PR and linked issue with the diff, regression coverage and
validation evidence. It has no delivery helper. The state ref reserves a review separately from
repair attempts and records the session ID, head, base, dispatch ID, count and observed status.
The dispatcher reads the matching session's completed root answer directly. Comments, cached
status and the repairer's own checkpoint cannot supply a verdict. The session's output is
constrained to a JSON schema with the full head SHA, status and evidence. The verdict follows the
head, so a base that advanced during the review doesn't void it. Evidence past 2,000 characters
is cut.

PRs with an acceptance reservation or receipt use the v2 dispatch state prefix. The current
dispatcher reads both v1 and v2. An older v1-only dispatcher rejects those refs before it can
drop review counts or deliver a conditional follow-up as ordinary work. After a rollback,
restore a compatible dispatcher to resume those PRs. Preserve the refs.

- A rejection routes the findings to the existing validated repair worker. Ordinary authorization,
  exact snapshot deduplication, attempt limits and bundle verification still apply. A changed
  head needs fresh review. Master movement alone preserves the exact-head product verdict.
  Pending checks and unchanged accepted results start no product sessions.
- A blocked or malformed result needs owner inspection. Use Wake repair agent on master with
  `retry_pr` and `retry_head` to retry that current head. At most six reviews run per PR plus one
  explicit extra review. A request OpenAI refused (400, 401, 403 or 404) releases its reservation.
  An unconfirmed reservation stays locked. Inspect the API audit before recovering it just as for
  a pending repair.
- The report compares the synthetic merge named in the required aggregate log with GitHub's
  Git parents. Both the base and PR head must match. This comparison assumes the workflow
  reports its checkout accurately. PR-controlled log text cannot independently attest what
  ran. Missing evidence stays unconfirmed.
- Only when auto-merge is already enabled and GitHub reports BEHIND does the validated worker
  integrate the exact base. Delivery checks that auto-merge remains enabled and the candidate
  contains that base. The writer reads auto-merge again after the final fetch. Git leases the
  branch head only, so disabling auto-merge after that read may leave a push in flight.
  The next head must pass CI and review again. GitHub reports BEHIND only when
  branch rules require an up-to-date head, which `Protect master` doesn't today. An old tested
  base alone is reported but starts no session.
- A held PR stays held for the owner. The workflow never enables auto-merge or calls a merge
  endpoint. GitHub can merge an already enabled PR as soon as its protections permit. This
  asynchronous review isn't a required branch protection check and cannot delay GitHub, so it
  only gates PRs you leave with auto-merge off.

The read-only report distinguishes an observed merge from a verified accepted delivery. The
latter requires the accepted delivered head, green required CI, GitHub's merge time and commit,
and a first parent matching the tested base. Another merge strategy or a changed base may
leave acceptance unconfirmed even when GitHub records a merge. The report checks the 20 most
recently updated PRs within 14 days.
