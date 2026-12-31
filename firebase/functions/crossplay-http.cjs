const { createHmac } = require("node:crypto");
const { isIP } = require("node:net");
const { CrossplayError, requireValue } = require("./crossplay-errors.cjs");
const { createIdentity, keys } = require("./crossplay-identity.cjs");
const { createUsage } = require("./coop-usage.cjs");
const { createRooms } = require("./crossplay-rooms.cjs");

const OPERATIONS = /^[a-z]+\/[a-z]+(?:-[a-z]+)*$/;
const WINDOW_MS = 60_000;
const JSON_LIMIT = 128 * 1024;
const TRANSFER_LIMIT = 8 * 1024 * 1024 + 4096;
const BULK_OPERATIONS = new Set([
  "scores/couch",
  "save/read",
  "save/download",
  "save/publish",
  "transfer/get",
  "transfer/put",
]);
const AUDIT = new Set([
  "auth/revoke",
  "room/join",
  "room/reconnect",
  "room/remove",
  "room/withdraw",
  "save/publish",
]);

function operationName(path) {
  if (!path?.startsWith("/")) return "";
  return path.slice(1);
}

function createCrossplay({
  store,
  verifyFirebase,
  verifySteam,
  origins,
  quotaKey,
  extensions,
  scores,
  isStopped = async () => false,
  healthy = async () => true,
  audit = () => undefined,
  usage,
  permitted,
  clock = Date.now,
}) {
  requireValue(quotaKey?.length >= 24, 503, "unavailable");
  const meter = usage && createUsage(store, usage, clock);
  if (meter) store = meter.store;
  const identity = createIdentity({
    store,
    verifyFirebase,
    verifySteam,
    clock,
  });
  const rooms = createRooms({
    store,
    inviteKey: quotaKey,
    renewed: meter?.renewed,
    permitted,
    extensions,
  });

  function callerAddress(request) {
    // Cloud Run's front end appends the peer it observed. Earlier entries are
    // caller-supplied. COOP_TRUSTED_PROXY_HOPS skips extra proxies we operate
    // after that front end; zero matches a function exposed directly on Cloud Run.
    const configured = Number(process.env.COOP_TRUSTED_PROXY_HOPS ?? "0");
    const hops =
      Number.isInteger(configured) && configured >= 0 && configured <= 5
        ? configured
        : 0;
    const forwarded = String(request.get?.("x-forwarded-for") ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    const selected = forwarded[forwarded.length - 1 - hops];
    if (isIP(selected)) return selected;
    const socketAddress = request.socket?.remoteAddress;
    return isIP(socketAddress) ? socketAddress : "unknown";
  }

  function hashedIp(request) {
    return createHmac("sha256", quotaKey)
      .update(callerAddress(request))
      .digest("hex");
  }

  function limit(scope, value, max) {
    const now = clock();
    const window = Math.floor(now / WINDOW_MS);
    return store
      .consume([
        {
          id: `${scope}-${value}-${window}`,
          max,
          expiresAt: (window + 2) * WINDOW_MS,
        },
      ])
      .then((accepted) => {
        requireValue(accepted, 429, "rate_limited");
      });
  }

  function stopped() {
    meter?.runtimeRead();
    return isStopped();
  }

  async function handle(request, response) {
    response.set("Cache-Control", "no-store");
    response.set("Referrer-Policy", "no-referrer");
    response.set("X-Content-Type-Options", "nosniff");
    const operation = operationName(request.path);
    const origin = request.get("origin");
    meter?.begin(operation);
    let failed;
    try {
      if (origin) {
        requireValue(origins.includes(origin), 403, "forbidden");
        response.set("Access-Control-Allow-Origin", origin);
        response.set("Vary", "Origin");
      }
      if (request.method === "OPTIONS" && origin) {
        requireValue(OPERATIONS.test(operation), 404, "not_found");
        response.set("Access-Control-Allow-Methods", "POST, OPTIONS");
        response.set(
          "Access-Control-Allow-Headers",
          "Authorization, Content-Type",
        );
        response.status(204).end();
        return;
      }
      if (request.method === "GET" && operation === "healthz") {
        requireValue(
          !(await stopped()) && (await healthy()),
          503,
          "unavailable",
        );
        response.status(200).json({ status: "ok" });
        return;
      }
      requireValue(request.method === "POST", 405, "method_not_allowed");
      requireValue(
        OPERATIONS.test(operation) && !request.originalUrl?.includes("?"),
        404,
        "not_found",
      );
      requireValue(
        /^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
          request.get("content-type") ?? "",
        ),
        415,
        "invalid_request",
      );
      const bulk =
        operation === "scores/couch" || /^(save|transfer)\//.test(operation);
      requireValue(!bulk || BULK_OPERATIONS.has(operation), 404, "not_found");
      const maxBytes = bulk ? TRANSFER_LIMIT : JSON_LIMIT;
      requireValue(
        Buffer.isBuffer(request.rawBody) && request.rawBody.length <= maxBytes,
        413,
        "payload_too_large",
      );
      requireValue(!(await stopped()), 503, "unavailable");
      const exchange =
        operation === "auth/google" ||
        operation === "auth/firebase" ||
        operation === "auth/steam";
      const authorization = request.get("authorization");
      const actor = exchange ? undefined : await identity.auth(authorization);
      if (operation === "scores/couch")
        await limit("couch-score", actor.account, 6);
      if (actor && bulk) await limit("bulk", actor.account, 20);
      let requestBody;
      try {
        requestBody = JSON.parse(request.rawBody.toString("utf8"));
      } catch {
        throw new CrossplayError(400, "invalid_request");
      }

      let result;
      if (exchange) {
        const provider = operation.slice(5);
        requireValue(
          provider === "steam" ? !origin : !!origin,
          403,
          "forbidden",
        );
        await limit("auth-ip", hashedIp(request), 128);
        result = await identity.exchange(
          provider,
          requestBody,
          limit,
          authorization,
        );
      } else {
        if (operation === "auth/revoke") {
          keys(requestBody);
          await store.revoke(actor.account, actor.tokenHash);
          result = {};
        } else {
          await limit("account", actor.account, 240);
          if (operation === "room/join")
            await limit("join-ip", hashedIp(request), 80);
          result =
            scores && operation.startsWith("scores/")
              ? await scores(operation, actor, requestBody)
              : await rooms.handle(operation, actor, requestBody, limit);
          if (bulk && operation !== "save/publish") {
            requireValue(
              !response.destroyed && !(await stopped()),
              503,
              "unavailable",
            );
            await identity.auth(authorization);
          }
        }
      }
      if (AUDIT.has(operation)) audit({ operation, status: 200 });
      response.status(200).json(result);
    } catch (error) {
      const expected = error instanceof CrossplayError;
      const status = expected ? error.status : 503;
      failed = status;
      if (status >= 500 || status === 429 || AUDIT.has(operation))
        audit({
          operation: AUDIT.has(operation) ? operation : "request",
          status,
        });
      response
        .status(status)
        .json({ error: expected ? error.code : "unavailable" });
    } finally {
      meter?.end(failed);
    }
  }

  return { handle, loadRoom: rooms.loadRoom };
}

module.exports = { createCrossplay, JSON_LIMIT, TRANSFER_LIMIT };
