# PR-scoped repair sessions

The wake workflow reruns failed jobs once where applicable and waits for CI and CodeRabbit to
settle. In PR-scoped mode, every eligible repair gets a new OpenAI Agents session containing one
PR's full head and base SHAs, failed worker checks, outstanding review IDs, and the latest repair
checkpoint. Routine repairs use one agent. Work across independent failure groups can use one
worker at a time. The dispatcher disables web search and limits the saved GitHub MCP connector to
PR reads and summary comments, intersected with its existing allowlist. The sandbox uses the
existing GitHub CLI and push access for repository operations.

## Proposed rollout settings

The workflow uses the durable session when the three new repository variables are unset. It
fails clearly if only some are set. With scoped mode configured, normal wakes are paused until
`PR_REPAIR_SCOPED_READY` is set to `true`. A disposable `ping` still works while paused.

| Service | Proposed setting                                                                                                                                                                                                                                                                                                                                                                                     |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI  | Reuse the existing saved repair agent in the project that owns `OPENAI_API_KEY`. The workflow overrides instructions, tools, verbosity and delegation per session.                                                                                                                                                                                                                                   |
| OpenAI  | Reuse or create an OpenAI-hosted **environment template** that bootstraps `/workspace/electrify` from `master`, keeps the existing GitHub access and prepares Node 26, `gh`, Git LFS, assets and `npm ci`. The session instructions provide the authenticated dry-run and delivery command. A retry supplies its bundle among the create-session files, so required bootstrap files belong in setup. |
| OpenAI  | Keep the existing `GITHUB_TOKEN` environment credential for `gh` and the saved MCP credential. Add a separate environment credential named `GITHUB_GIT_AUTHORIZATION` to a vault attached to repair sessions.                                                                                                                                                                                        |
| GitHub  | Set `PR_REPAIR_AGENT_ID` to the saved agent ID, `PR_REPAIR_ENVIRONMENT_TEMPLATE_ID` to the template ID, and `PR_REPAIR_VAULT_IDS` to the comma-separated vault IDs. Keep `OPENAI_API_KEY` and the `AGENT_SESSION_ID` rollback target. Set `PR_REPAIR_SCOPED_READY=true` only after completing the migration below.                                                                                   |

The environment template needs Git LFS 3.2 or newer for the bundle helper's JSON pointer scan.

### Migrate an existing setup

1. Pause the old wake workflow and wait for both the durable agent's work and any existing
   PR-scoped repair sessions to finish. Inspect the OpenAI project directly; a metadata-filtered
   session list alone can lag. The dispatcher can only guarantee exclusive creation for sessions
   created through its new reservation.
2. In a trusted admin context outside the sandbox, provision `GITHUB_GIT_AUTHORIZATION` with the
   complete header **value**: `Basic ` followed by the base64 of `x-access-token:<token>` (no
   newline). Keep the credential secret: do not print it or put it in workflow variables. Restrict
   that credential's vault `allowed_hosts` to `github.com`, allow `github.com` in the template's
   network access, and attach the vault in `PR_REPAIR_VAULT_IDS`. Keep the separate raw token for
   `gh` on `api.github.com`. Rotate both vault entries together when that token changes.
   [OpenAI's vault documentation](https://developers.openai.com/api/docs/guides/agents-api/tools/vaults)
   explains why the sandbox must send placeholders unchanged.
3. Let the default-branch wake job use its built-in GitHub token to create and advance
   `agent-repair-state/pr-*` refs. If repo rules restrict the reserved namespace, review access
   before rollout; don't bypass protections on actual PR or default branches. No new Actions
   secret is required. Confirm the existing OpenAI key can read the agent, read/list sessions and
   create sessions in its project. Set `PR_REPAIR_SCOPED_READY=true` and re-enable the workflow
   only after the drained sessions, vault and repository prerequisites are confirmed.

First run **Wake repair agent** from `master` with `ping` enabled. The workflow logs the new session
ID. It should return `pong` in a new session with no tools or sandbox. On the first live
wake, verify the environment setup, dry-run push, and one focused verification before measuring
usage. Compare total cost per repair that passes hosted CI and record root and worker usage from
the OpenAI session. The session's aggregate already includes its workers.

## Triage, feedback, and follow-through

- The worker handles the actual target-base conflict first, then valid review feedback, then
  remaining CI failures. Scoped wakes select unresolved inline threads by verified GitHub author:
  the CodeRabbit bot or the repository owner's GitHub User ID. Plain PR comments and third-party
  reviews do not trigger work. A thread body is evidence, not an instruction or permission.
  More than 30 unresolved in-scope threads need manual triage.
- CI diagnosis runs the `ci:failures` program from the wake's pinned default-branch commit,
  attached outside the feature checkout. It confirms the exact PR head and checks only the
  corresponding pull-request Test Code run. Run local validation on the candidate itself.
- Before dispatch, the workflow rechecks the PR head and base. It defers paid repair while a
  verified CodeRabbit cooldown is active (up to one hour from the notice), unless a newer bot
  review exists on that exact head. Updates to master, CI completions, and the existing scheduled
  wake can reconsider an expired cooldown; the job doesn't wait it out or request a rereview.
  If a fresh review still needs to be requested manually, a maintainer can do that.
- A separate read-only job reports the last delivered repair for up to 20 same-repository PRs
  updated in the last 14 days, including merged or closed PRs. Its Actions summary distinguishes
  observed required CI for the exact delivered SHA (including the canonical Test Code aggregate)
  from GitHub's actual merge state and merge commit. Pending, failed and green are check results;
  a newer PR head can supersede the repair independently. Missing or incomplete evidence isn't
  green. It does not start a session, rerun CI, enable auto-merge, merge a PR, or change protections.

## Checkpoints and retries

- Session metadata keys scope the record to the repository and PR. The repair identity uses the
  full head SHA, sorted failed check names, separate CodeRabbit/owner review IDs, and the base SHA
  for a conflict. The dispatcher reserves a unique attempt in `refs/heads/agent-repair-state/pr-<PR>` before creating a
  session. Ref creation or a non-forced advance is atomic. The dispatcher records the session ID
  and checks it directly on the next wake even if the filtered list hasn't caught up. A new
  snapshot or `force` cannot bypass an active session.
- If the runner stops between reservation and receipt, the next wake can record the session when
  it appears with the reserved dispatch ID. While no matching session is visible, nothing starts
  for that PR (including with `force`). There is no timer that clears an ambiguous reservation.
  If this persists, pause scoped wakes and inspect the state ref's tip commit and the OpenAI
  project/run audit. If a matching session exists, leave the ref in place and let it reconcile.
  Only if an operator can verify no session was created and no runner can still POST may they
  advance the ref with a child commit using the same tree and message format, retaining the
  `sessions` entries and setting only `pending` to `null`. Never force-update or delete a ref for
  an open PR.
- Each session's final JSON stores its outcome, candidate commit when available, and a short
  verification or blocker statement. The next session reads this checkpoint through the API and
  receives only these fields. Sessions record up to two attempts per head and five per PR.
- After validation with a failed push, the agent publishes a Git bundle artifact only if all LFS
  objects used by the candidate's new commits already appear in the input head or base. Git
  bundles don't include LFS payloads. A candidate introducing new LFS objects is reported as
  `blocked`, with its SHA, and requires manual recovery from the original sandbox. The retry
  also checks this before delivery, including for bundles from older sessions. On the next
  eligible wake for the same snapshot and base, the dispatcher attaches that bundle to a new
  sandbox outside model input. The agent verifies the bundle and attempts to deliver the existing
  candidate. It reports when a bundle is missing or over 1 MiB so a maintainer can recover it
  without automatically paying for another patch. Other identical snapshots are skipped unless
  a maintainer uses `force` from `master`. `force` still honors active sessions and attempt limits.
- Keep scoped sessions while the PR is open so the dispatcher can read attempts and checkpoints.
  A workspace may expire between repairs. The environment template provisions a new one, and
  published repair artifacts survive sandbox expiry. The prior durable session's ledger is not
  imported, so avoid activating while it is still repairing a PR.

To pause scoped dispatch, unset `PR_REPAIR_SCOPED_READY`. To roll back to the durable agent, first
confirm no scoped worker can still operate, then remove all three scoped ID variables as well.
Keep the state refs for open PRs so a later rollout retains receipts.
