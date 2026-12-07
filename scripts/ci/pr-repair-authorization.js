// GitHub user IDs survive renames. The dedicated delivery App identifies itself at mint time.
const toddUserId = 775657;
const approvalQuery = `query($owner:String!, $repo:String!, $pr:Int!, $before:String) {
  repository(owner:$owner, name:$repo) { pullRequest(number:$pr) {
    state isDraft headRefOid
    comments(last:100, before:$before) {
      pageInfo { hasPreviousPage startCursor }
      nodes { body lastEditedAt isMinimized authorAssociation author { __typename login ... on User { databaseId } } }
    }
  } }
}`;

function repairAuthorization({ repository, readPull, runGh, appSlug }) {
  const [owner, repo] = repository.split("/");
  const trusted = (actor) =>
    (actor?.type === "User" && actor.id === toddUserId) ||
    (actor?.type === "Bot" &&
      Boolean(appSlug) &&
      actor.login === `${appSlug}[bot]`);
  const api = async (...args) => JSON.parse(await runGh(["api", ...args]));

  async function maintainerApproved(pr, head) {
    let before;
    const checkedAuthors = new Set();
    for (;;) {
      const { data, errors } = await api(
        "graphql",
        "-f",
        `query=${approvalQuery}`,
        "-f",
        `owner=${owner}`,
        "-f",
        `repo=${repo}`,
        "-F",
        `pr=${pr}`,
        ...(before ? ["-f", `before=${before}`] : []),
      );
      const pull = data?.repository?.pullRequest;
      if (
        errors?.length ||
        pull?.state !== "OPEN" ||
        pull.isDraft !== false ||
        pull.headRefOid !== head
      )
        return false;
      for (const comment of pull.comments.nodes) {
        const authorId = comment.author?.databaseId;
        if (
          comment.body.trim() !== `/approve-repair ${head}` ||
          comment.lastEditedAt !== null ||
          comment.isMinimized !== false ||
          comment.author?.__typename !== "User" ||
          !["OWNER", "MEMBER", "COLLABORATOR"].includes(
            comment.authorAssociation,
          ) ||
          !Number.isSafeInteger(authorId) ||
          checkedAuthors.has(authorId)
        )
          continue;
        checkedAuthors.add(authorId);
        // Recheck the current role even for a comment marked OWNER or COLLABORATOR.
        let member;
        try {
          member = await api(
            `repos/${repository}/collaborators/${encodeURIComponent(comment.author.login)}/permission`,
          );
        } catch {
          // An unverified or removed collaborator cannot block another maintainer's approval.
          continue;
        }
        if (
          member.user?.id === authorId &&
          ["maintain", "admin"].includes(member.role_name)
        )
          return true;
      }
      const { hasPreviousPage, startCursor } = pull.comments.pageInfo;
      if (!hasPreviousPage || !startCursor || startCursor === before)
        return false;
      before = startCursor;
    }
  }

  return async ({ pr, head }) => {
    const pull = await readPull(pr);
    const source = pull.head?.repo?.full_name;
    if (
      pull.number !== pr ||
      pull.state !== "open" ||
      pull.draft !== false ||
      pull.base?.repo?.full_name !== repository ||
      pull.head?.sha !== head ||
      !pull.head.ref ||
      !/^[\w.-]+\/[\w.-]+$/.test(source ?? "")
    )
      return null;
    const scope = source === repository ? "same-repository" : "fork";
    if (trusted(pull.user)) {
      const ref = `refs/heads/${pull.head.ref}`;
      // Never filter by actor. A newer push by anyone else must take precedence.
      let latest;
      try {
        [latest] = await api(
          `repos/${source}/activity?ref=${encodeURIComponent(ref)}&direction=desc&per_page=1`,
        );
      } catch {
        // Missing activity (including on a fork) still allows explicit approval.
      }
      if (
        latest?.ref === ref &&
        latest.after === head &&
        ["push", "force_push", "branch_creation", "pr_merge"].includes(
          latest.activity_type,
        ) &&
        trusted(latest.actor)
      )
        return scope;
    }
    return (await maintainerApproved(pr, head)) ? scope : null;
  };
}

module.exports = { repairAuthorization };
