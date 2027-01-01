#!/usr/bin/env node
/**
 * The verdict behind the required `check` job: every build and test worker must have succeeded.
 *
 * One infrastructure outcome is not a verdict on the commit. When GitHub never assigns a hosted
 * runner to a native build (macOS arm64 capacity is the usual case), the job ends "cancelled"
 * in the jobs API, no runner and no steps, and `needs.platform.result` calls it "abandoned".
 * Nothing ran, so nothing can have failed. That leaves the job
 * grey and `check` green, with a warning that the build was not verified. Anything that started
 * and was then cancelled, failed or timed out still fails the gate, as does every other worker.
 *
 * The job list comes from the API because `needs.platform.result` summarizes the whole matrix.
 * The gate fails closed when the list is unavailable, incomplete or does not explain the
 * cancellation.
 *
 * Inputs: NEEDS (`toJSON(needs)`), GITHUB_REPOSITORY, GITHUB_RUN_ID and GH_TOKEN.
 */
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");

/** The only worker whose never-started jobs are forgiven, and the job that runs this gate. */
const FORGIVEN_WORKER = "platform";
const GATE_JOB = "check";
const FINISHED_WELL = new Set(["success", "skipped"]);
/** What `needs.<job>.result` reports for a worker that has jobs which may never have started. */
const UNSTARTED_RESULTS = new Set(["cancelled", "abandoned"]);

/** A job GitHub cancelled before any runner picked it up: no runner was assigned and no step ran. */
function neverGotRunner(job) {
  return (
    job.conclusion === "cancelled" &&
    !job.runner_id &&
    !job.runner_name &&
    (job.steps ?? []).length === 0
  );
}

/**
 * Judge every worker in `needs`. `loadJobs` is called only when a native build was cancelled or abandoned.
 * Returns the reasons the gate must fail and the jobs that never ran but were forgiven.
 */
function evaluate(needs, loadJobs) {
  const problems = [];
  const unverified = [];
  const workers = Object.entries(needs ?? {});
  if (workers.length === 0) problems.push("no workers were reported");
  else
    for (const name of ["cpu", "simulation"])
      if (!Object.hasOwn(needs, name))
        problems.push(name + " was not reported");
  for (const [name, { result } = {}] of workers) {
    if (result === "success") continue;
    if (name !== FORGIVEN_WORKER || !UNSTARTED_RESULTS.has(result)) {
      problems.push(`${name} finished ${result || "without a result"}`);
      continue;
    }
    let jobs;
    try {
      jobs = loadJobs();
    } catch (error) {
      problems.push(
        `${name} was ${result} and its jobs could not be inspected: ${error.message}`,
      );
      continue;
    }
    const unsuccessful = jobs.filter(
      (job) => job.name !== GATE_JOB && !FINISHED_WELL.has(job.conclusion),
    );
    for (const job of unsuccessful)
      if (neverGotRunner(job)) unverified.push(job.name);
      else
        problems.push(`${job.name} finished ${job.conclusion ?? "unfinished"}`);
    if (unsuccessful.length === 0)
      problems.push(`${name} was ${result}, but no job explains it`);
  }
  return { problems, unverified };
}

/** List the latest execution of this run's jobs, refusing a partial list. */
function fetchJobs(env = process.env, exec = execFileSync) {
  const { GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: run } = env;
  if (!repository || !run)
    throw new Error("GITHUB_REPOSITORY and GITHUB_RUN_ID are required");
  const body = JSON.parse(
    exec(
      "gh",
      [
        "api",
        `repos/${repository}/actions/runs/${run}/jobs?filter=latest&per_page=100`,
      ],
      { encoding: "utf8", env, windowsHide: true },
    ),
  );
  if (!Array.isArray(body.jobs) || body.jobs.length < body.total_count)
    throw new Error(
      `${body.jobs?.length ?? 0} of ${body.total_count} jobs were listed`,
    );
  return body.jobs;
}

function main(
  env = process.env,
  log = (line) => process.stdout.write(`${line}\n`),
  listJobs = fetchJobs,
) {
  let needs;
  try {
    needs = JSON.parse(env.NEEDS || "");
  } catch {
    log(
      "::error title=Workers not reported::NEEDS is not the JSON of the needs context",
    );
    return 1;
  }
  const { problems, unverified } = evaluate(needs, () => listJobs(env));
  const summary = [];
  if (problems.length > 0) {
    for (const problem of problems)
      log(`::error title=Worker not verified::${problem}`);
    summary.push(
      "### Workers did not all succeed",
      "",
      ...problems.map((p) => `- ${p}`),
    );
  } else if (unverified.length > 0) {
    const names = unverified.join(", ");
    log(
      `::warning title=Not verified::${names} never got a runner, so it did not run. Every other worker succeeded. Rerun the failed jobs to verify it.`,
    );
    summary.push(
      "### Not verified",
      "",
      `${names} never got a runner from GitHub, so it did not run and nothing failed.`,
      "Every other worker succeeded. Rerun the failed jobs for evidence from it.",
    );
  }
  if (env.GITHUB_STEP_SUMMARY && summary.length > 0)
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
  return problems.length > 0 ? 1 : 0;
}

if (require.main === module) process.exitCode = main();

module.exports = { evaluate, fetchJobs, main, neverGotRunner };
