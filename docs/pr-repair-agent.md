# PR-scoped repair sessions

A hosted repair session checks out one open same-repository PR, tests a candidate, and exports a Git
bundle. The sandbox has no GitHub credentials. A GitHub-hosted job running the default branch's
workflow imports and verifies the bundle in a fresh bare repository. It uses its short-lived
`GITHUB_TOKEN` for a fast-forward push to the exact PR branch, then reads the remote SHA to confirm
it. The writer does not check out or execute PR files, use PR Git configuration, or run Git hooks.

## Enable scoped repair

1. Keep `PR_REPAIR_SCOPED_READY=false` while migrating. Let existing repair sessions finish and
   verify this directly in the OpenAI project. Remove access to the old write credentials, including
   the legacy durable session and template. Revoke the obsolete Git push token when no other
   authorized deployment uses it. The workflow no longer attaches a Vault or dispatches to the
   durable session.
2. Create and smoke-test a fresh [hosted toolchain template](#prepare-the-hosted-toolchain).
   Keep its sandbox free of GitHub credentials, SSH or deploy keys, and Vault attachments. The agent
   uses public GitHub endpoints and the saved GitHub MCP connector's read-only PR and CI tools.
   The wake runner supplies bounded excerpts from failed Test Code jobs on the exact PR head.
3. Set `PR_REPAIR_AGENT_ID` to the saved agent ID and `PR_REPAIR_READ_ONLY_TEMPLATE_ID` to the new
   template ID. Keep the `OPENAI_API_KEY` Actions secret. Confirm the key can read the agent and
   read, list, and create sessions. Old template and Vault settings have no effect on this workflow.
4. While still paused, run **Wake repair agent** with `delivery_canary` enabled. The isolated GitHub
   Actions job creates a branch under `agent-repair-canary/`, pushes one empty commit through the
   same bundle import and delivery code, and logs the verified remote SHA. It starts no repair
   session. The separate `ping` input only checks the OpenAI API connection.
5. Once the credential-free template and hosted push are verified, set `PR_REPAIR_SCOPED_READY=true`
   to enable repair. GitHub may require a maintainer to approve **Test Code** after repairs pushed
   with `GITHUB_TOKEN`. Keep GitHub's branch rules in place and approve the PR's workflow run when
   needed. [GitHub token behavior](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs)

## Prepare the hosted toolchain

Generate the Agents API template request from a checked-out default branch whose full Git
commit SHA is `REVISION`:

```sh
node scripts/ci/pr-repair-template.js --revision "$REVISION" > repair-template.json
```

The request pins CI's Node version, installs Git LFS, ripgrep, jq and tini, and seeds a checkout
from the public repository. Before the first model turn, its setup script installs the locked
dependencies, checks LFS assets, installs the CI Playwright headless shell and its Linux
dependencies, and launches a synthetic camera and WebGL2 smoke test. The template sets
`PLAYWRIGHT_BROWSERS_PATH` for both setup and later repair commands. For restricted egress,
pass `--browser-mirror` with an approved HTTPS base URL that serves both Playwright's locked
Chromium and FFmpeg artifacts. Playwright still selects the exact revisions from Electrify's
lockfile.

Submit the request to `POST /v1/agents/environments/templates` with the `OpenAI-Beta: agents=v1`
header. For a smoke test without a model turn, send this body to
`POST /v1/agents/environments` using the returned template ID:

```json
{
  "environment": {
    "type": "openai_hosted",
    "environment_template_id": "YOUR_TEMPLATE_ID"
  }
}
```

Read `GET /v1/agents/environments/<environment-id>` until the environment is `connected` or
`failed`. After setup succeeds, test the validation handoff in a disposable session on the
prepared checkout. Attach the worker and its coordination module using the paths in
`dispatch-pr-repair.js`, start a small validation plan, and confirm that the programmatic wait
returns its terminal result after the
start call has exited. Switch `PR_REPAIR_READ_ONLY_TEMPLATE_ID` after both checks pass. Repeat
them when changing the template or updating the installed Playwright revision.
[OpenAI hosted environments](https://developers.openai.com/api/docs/guides/agents-api/environments/openai-hosted)

## Validation handoff

The agent gives the supervised worker the candidate's exact base and selected gates. The
worker runs `check:repair` once, including prepush, and requests verified resume for valid
prior gate and renderer evidence. Compatible Playwright cases share one run per runner,
project and file. Every requested case must pass on its first attempt.

The programmatic tool waits for a terminal JSON result without calling the model between
status reads. The result identifies the tested head and base. Failures include a bounded
excerpt and a path to the sandbox log. An interrupted wait can resume with the same run ID.
A lost worker signals its surviving test supervisor before another run can be attempted.

## Checkpoints and retries

- The workflow waits until CI and CodeRabbit settle before dispatch. Session metadata scopes each
  attempt to one repository, PR and full head and base SHAs. The dispatcher reserves a session on
  `refs/heads/agent-repair-state/pr-<PR>` before creating it, and checks recorded receipts directly.
  A different snapshot and a manual `force` both respect a live session or unresolved reservation.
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

The default-branch runner checks unresolved inline reviews by CodeRabbit or the repository owner, then rechecks the head, base, and any active CodeRabbit cooldown before starting a repair. Other comments are not instructions or repair triggers. A later wake retries deferred work; requesting a full CodeRabbit review remains manual.

The read-only follow-through job reports the trusted runner's last verified push for each recent PR. It checks GitHub for that commit's required CI and the PR's actual merge status separately. A sandbox export, attempted delivery, or passing check alone isn't a merge.
