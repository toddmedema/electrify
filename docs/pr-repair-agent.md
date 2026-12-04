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
fails clearly if only some are set. Apply these settings after review and after the old session is
idle.

| Service | Proposed setting                                                                                                                                                                                                                                                                                                                                                                                               |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI  | Reuse the existing saved repair agent in the project that owns `OPENAI_API_KEY`. The workflow overrides instructions, tools, verbosity and delegation per session.                                                                                                                                                                                                                                             |
| OpenAI  | Reuse or create an OpenAI-hosted **environment template** that bootstraps `/workspace/electrify` from `master`, keeps the existing GitHub access and prepares Node 26, `gh`, Git LFS, assets and `npm ci`. Provision the existing push helper at `/workspace/PUSH.md` in setup, outside the checkout. A retry supplies its bundle among the create-session files, so required bootstrap files belong in setup. |
| OpenAI  | Reuse the vaults for the existing sandbox GitHub credential and the saved GitHub MCP credential. The new sessions attach these vaults explicitly.                                                                                                                                                                                                                                                              |
| GitHub  | Set `PR_REPAIR_AGENT_ID` to the saved agent ID, `PR_REPAIR_ENVIRONMENT_TEMPLATE_ID` to the environment template ID, and `PR_REPAIR_VAULT_IDS` to the comma-separated OpenAI vault IDs. Keep the existing `OPENAI_API_KEY` secret and `AGENT_SESSION_ID` rollback target.                                                                                                                                       |

No additional GitHub Actions token permissions are needed. Confirm the existing OpenAI key can get
the saved agent and list and create sessions in its project. The new path relies on the saved
session metadata and the existing workflow serialization for dispatch state. It uses no Actions
cache writes.

First run **Wake repair agent** from `master` with `ping` enabled. The workflow logs the new session
ID. It should return `pong` in a new session with no tools or sandbox. On the first live
wake, verify the environment setup, dry-run push, and one focused verification before measuring
usage. Compare total cost per repair that passes hosted CI and record root and worker usage from
the OpenAI session. The session's aggregate already includes its workers.

## Checkpoints and retries

- Session metadata keys scope the record to the repository and PR. The repair identity uses the
  full head SHA, sorted failed check names and review IDs, and the base SHA for a conflict. The
  create request has a stable idempotency key per attempt. The dispatcher skips an active PR even
  if a newer snapshot arrives.
- Each session's final JSON stores its outcome, candidate commit when available, and a short
  verification or blocker statement. The next session reads this checkpoint through the API and
  receives only these fields. Sessions record up to two attempts per head and five per PR.
- After validation with a failed push, the agent publishes a Git bundle artifact. On the next
  eligible wake for the same snapshot and base, the dispatcher attaches that bundle to a new
  sandbox outside model input. The agent verifies the bundle and attempts to deliver the existing
  candidate. It reports when a bundle is missing or over 1 MiB so a maintainer can recover it
  without automatically paying for another patch. Other identical snapshots are skipped unless
  a maintainer uses `force` from `master`. `force` still honors active sessions and attempt limits.
- Keep scoped sessions while the PR is open so the dispatcher can read attempts and checkpoints.
  A workspace may expire between repairs. The environment template provisions a new one, and
  published repair artifacts survive sandbox expiry. The prior durable session's ledger is not
  imported, so avoid activating while it is still repairing a PR.

To roll back, remove all three PR-scoped Actions variables after the new sessions finish. The workflow
then uses `AGENT_SESSION_ID` again.
