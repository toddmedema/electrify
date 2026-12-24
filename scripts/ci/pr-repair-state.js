const maxAttemptsPerPr = 5;
const refPrefix = "heads/agent-repair-state/pr-";
const legacyPrefix = "Electrify repair dispatch v1\n\n";
// A v1-only writer drops reviewer ownership and can treat conditional follow-up
// bundles as ordinary repairs. Keep it off refs with an acceptance reservation.
const acceptancePrefix = "Electrify repair dispatch v2\n\n";
const shaPattern = /^[a-f0-9]{40}$/;
const sessionIdPattern = /^sess_[A-Za-z0-9_-]{1,144}$/;
const claimPattern = /^[a-f0-9-]{36}$/;
const threadIdPattern = /^[A-Za-z0-9_=-]{1,128}$/;

function validReviewThread(thread) {
  return (
    typeof thread?.id === "string" &&
    threadIdPattern.test(thread.id) &&
    typeof thread.updatedAt === "string" &&
    Number.isFinite(Date.parse(thread.updatedAt))
  );
}

function validReviewThreads(threads) {
  return (
    Array.isArray(threads) &&
    threads.length > 0 &&
    threads.length <= 30 &&
    threads.every(validReviewThread) &&
    new Set(threads.map(({ id }) => id)).size === threads.length
  );
}

function githubRequest(token, repository, fetchImpl = fetch) {
  return async (method, route, body, { missing = false } = {}) => {
    if (!token) throw new Error("Missing GitHub dispatch state token");
    const response = await fetchImpl(
      `https://api.github.com/repos/${repository}/git/${route}`,
      {
        method,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (missing && response.status === 404) return null;
    if (!response.ok)
      throw new Error(
        `GitHub repair state ${method} failed (HTTP ${response.status})`,
      );
    return response.json();
  };
}

function validState(state) {
  return (
    state &&
    Array.isArray(state.sessions) &&
    (state.manualRetry === undefined ||
      typeof state.manualRetry === "boolean") &&
    state.sessions.length <=
      maxAttemptsPerPr + Number(state.manualRetry === true) &&
    state.sessions.every((id) => sessionIdPattern.test(id)) &&
    new Set(state.sessions).size === state.sessions.length &&
    (state.acceptance == null ||
      (shaPattern.test(state.acceptance?.head) &&
        shaPattern.test(state.acceptance.base) &&
        (state.acceptance.status === undefined ||
          (state.acceptance.id &&
            ["accepted", "rejected"].includes(state.acceptance.status))) &&
        claimPattern.test(state.acceptance.dispatch) &&
        Number.isSafeInteger(state.acceptance.count) &&
        state.acceptance.count > 0 &&
        state.acceptance.count <= maxAttemptsPerPr + 2 &&
        (state.acceptance.id === undefined ||
          sessionIdPattern.test(state.acceptance.id)))) &&
    (state.lastDelivered === undefined ||
      shaPattern.test(state.lastDelivered)) &&
    (state.deliveryAttempt === undefined ||
      state.sessions.includes(state.deliveryAttempt)) &&
    (state.pendingDeliveryRestore === undefined ||
      state.sessions.includes(state.pendingDeliveryRestore)) &&
    (state.pending === null ||
      (typeof state.pending === "string" &&
        claimPattern.test(state.pending))) &&
    (state.reviewScope == null ||
      (claimPattern.test(state.reviewScope.dispatch) &&
        validReviewThreads(state.reviewScope.threads))) &&
    (state.pendingReview == null ||
      (shaPattern.test(state.pendingReview.commit) &&
        state.pendingReview.commit === state.lastDelivered &&
        validReviewThreads(state.pendingReview.threads)))
  );
}

function dispatchState(request, anchor) {
  let anchorTree;
  function refFor(pr) {
    if (!Number.isSafeInteger(pr) || pr < 1)
      throw new Error("Invalid repair state PR number");
    return refPrefix + pr;
  }

  return {
    async read(pr) {
      const ref = refFor(pr);
      const current = await request("GET", `ref/${ref}`, null, {
        missing: true,
      });
      if (!current)
        return { tip: null, tree: null, sessions: [], pending: null };
      const tip = current.object?.sha;
      if (current.ref !== `refs/${ref}` || !shaPattern.test(tip))
        throw new Error(`Invalid repair state ref for #${pr}`);
      const commit = await request("GET", `commits/${tip}`);
      const prefix = [legacyPrefix, acceptancePrefix].find((value) =>
        commit.message?.startsWith(value),
      );
      if (!prefix || !shaPattern.test(commit.tree?.sha))
        throw new Error(`Invalid repair state commit for #${pr}`);
      let state;
      try {
        state = JSON.parse(commit.message.slice(prefix.length));
      } catch {
        throw new Error(`Invalid repair state for #${pr}`);
      }
      if (!validState(state))
        throw new Error(`Invalid repair state for #${pr}`);
      return { ...state, tip, tree: commit.tree.sha };
    },

    async write(pr, before, state) {
      const ref = refFor(pr);
      state = {
        ...state,
        // An explicit null releases a review reservation that was never used.
        acceptance:
          state.acceptance === undefined ? before.acceptance : state.acceptance,
        lastDelivered: state.lastDelivered ?? before.lastDelivered,
        manualRetry: state.manualRetry ?? before.manualRetry,
        reviewScope: Object.hasOwn(state, "reviewScope")
          ? state.reviewScope
          : before.reviewScope,
        pendingReview: Object.hasOwn(state, "pendingReview")
          ? state.pendingReview
          : before.pendingReview,
      };
      if (!validState(state))
        throw new Error(`Invalid repair state for #${pr}`);
      if (!before.tip && !shaPattern.test(anchor))
        throw new Error("Invalid default-branch anchor for repair state");
      const tree =
        before.tree ??
        (anchorTree ??= (await request("GET", `commits/${anchor}`)).tree?.sha);
      if (!shaPattern.test(tree)) throw new Error("Invalid repair state tree");
      const commit = await request("POST", "commits", {
        tree,
        author: {
          name: "github-actions[bot]",
          email: "41898282+github-actions[bot]@users.noreply.github.com",
        },
        parents: [before.tip ?? anchor],
        message:
          (state.acceptance ? acceptancePrefix : legacyPrefix) +
          JSON.stringify({
            acceptance: state.acceptance,
            sessions: state.sessions,
            pending: state.pending,
            lastDelivered: state.lastDelivered,
            manualRetry: state.manualRetry,
            deliveryAttempt: state.deliveryAttempt,
            pendingDeliveryRestore: state.pendingDeliveryRestore,
            reviewScope: state.reviewScope,
            pendingReview: state.pendingReview,
          }),
      });
      if (!shaPattern.test(commit.sha))
        throw new Error(`Invalid new repair state commit for #${pr}`);
      // A create requires an unused ref; a non-forced update requires ancestry.
      // Two distinct claim commits sharing a parent cannot both win.
      const written = before.tip
        ? await request("PATCH", `refs/${ref}`, {
            sha: commit.sha,
            force: false,
          })
        : await request("POST", "refs", {
            ref: `refs/${ref}`,
            sha: commit.sha,
          });
      if (written.ref !== `refs/${ref}` || written.object?.sha !== commit.sha)
        throw new Error(`Repair state ref was not confirmed for #${pr}`);
      return { ...state, tip: commit.sha, tree };
    },
  };
}

module.exports = {
  dispatchState,
  githubRequest,
  maxAttemptsPerPr,
  sessionIdPattern,
  threadIdPattern,
  validReviewThread,
};
