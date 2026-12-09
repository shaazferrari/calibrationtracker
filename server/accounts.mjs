import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { Problem, requireValue, json, readJson, failure } from "./http.mjs";

const stretch = promisify(scrypt);
const COST = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const cookieName = "__Host-calibration";
const sessionSeconds = 8 * 3600,
  tempLifetime = 7 * 86400000;
const accessError =
  "Check your record card number and password, or contact Quality Control for access.";
const dummySalt = Buffer.from("calibration-dummy-verification");
const digest = (v) => createHash("sha256").update(v).digest();
const constantEqual = (a, b) => timingSafeEqual(digest(a), digest(b));
function normalizeCard(card) {
  if (typeof card !== "string" || card.length > 24) return "";
  const value = card.trim().toUpperCase().replace(/[\s-]/g, "");
  return /^[A-Z0-9]{2,20}$/.test(value) && /\d/.test(value) ? value : "";
}
function cardLabel(card) {
  return card.trim().toUpperCase().replace(/\s+/g, "");
}
async function hashPassword(value) {
  const salt = randomBytes(16);
  const hash = await stretch(value, salt, 32, COST);
  return { salt: salt.toString("base64"), hash: hash.toString("base64") };
}
async function matchesPassword(value, verifier) {
  const result = await stretch(
    value,
    verifier ? Buffer.from(verifier.salt, "base64") : dummySalt,
    32,
    COST,
  );
  return (
    timingSafeEqual(
      result,
      verifier ? Buffer.from(verifier.hash, "base64") : Buffer.alloc(32),
    ) && !!verifier
  );
}
const safePassword = (v) =>
  typeof v === "string" && v.length >= 10 && v.length <= 128;
const userKey = (rc) => "users/" + rc;
const read = (store, rc) =>
  store.getWithMetadata(userKey(rc), { type: "json", consistency: "strong" });
const write = (store, rc, account, etag) =>
  store.setJSON(
    userKey(rc),
    account,
    etag ? { onlyIfMatch: etag } : { onlyIfNew: true },
  );
const roleOf = (u) => (u.owner ? "calibration-admin" : "calibration-viewer");
const publicAccount = (u) => ({
  recordCard: u.label,
  mustChange: u.mustChange,
  canEdit: u.owner && !u.mustChange,
  canManage: u.owner && !u.mustChange,
});
const cookie = (value, age) =>
  cookieName +
  "=" +
  value +
  "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
  age;
const emptyCookie = () => ({ "Set-Cookie": cookie("", 0) });
function issue(u, rc, replace = false) {
  const raw = randomBytes(32).toString("base64url");
  const now = Date.now(),
    expires = Math.min(
      now + sessionSeconds * 1000,
      u.mustChange ? u.tempUntil : Infinity,
    );
  const live = replace
    ? []
    : u.sessions.filter((s) => s.expires > now).slice(-7);
  live.push({ hash: digest(raw).toString("hex"), expires });
  u.sessions = live;
  return {
    "Set-Cookie": cookie(
      rc + "." + raw,
      Math.max(0, Math.floor((expires - now) / 1000)),
    ),
  };
}
function freshAccount(label, displayName, owner, verifier) {
  return {
    label,
    displayName,
    owner,
    verifier,
    enabled: true,
    mustChange: true,
    tempUntil: Date.now() + tempLifetime,
    sessions: [],
    failed: 0,
    lockUntil: 0,
    revision: 1,
  };
}
async function bootstrap(store, rc, password, env) {
  const setting = env.TRACKER_OWNER_SETUP_PASSWORD;
  if (
    !safePassword(setting) ||
    !rc ||
    rc !== normalizeCard(env.TRACKER_OWNER_RC) ||
    !constantEqual(password, setting)
  )
    return;
  const owner = (
    await store.get("settings/owner", { type: "json", consistency: "strong" })
  )?.rc;
  if (owner && owner !== rc) return;
  if (!owner) {
    const claim = await store.setJSON(
      "settings/owner",
      { rc },
      { onlyIfNew: true },
    );
    if (
      !claim.modified &&
      (
        await store.get("settings/owner", {
          type: "json",
          consistency: "strong",
        })
      )?.rc !== rc
    )
      return;
  }
  const entry = await read(store, rc);
  if (
    entry &&
    (!entry.data.owner ||
      (entry.data.usedSetup &&
        (await matchesPassword(setting, entry.data.usedSetup))))
  )
    return;
  const verifier = await hashPassword(setting);
  const account =
    entry?.data ||
    freshAccount(
      cardLabel(env.TRACKER_OWNER_RC),
      "Register administrator",
      true,
      verifier,
    );
  Object.assign(account, {
    verifier,
    usedSetup: verifier,
    enabled: true,
    mustChange: true,
    tempUntil: Date.now() + tempLifetime,
    sessions: [],
    failed: 0,
    lockUntil: 0,
    revision: account.revision + 1,
  });
  await write(store, rc, account, entry?.etag);
}
async function signIn(store, data, env) {
  const rc = normalizeCard(data.recordCard),
    pw = data.password;
  requireValue(
    typeof pw === "string" && pw.length > 0 && pw.length <= 128,
    accessError,
    401,
  );
  await bootstrap(store, rc, pw, env);
  for (let n = 0; n < 5; n++) {
    const entry = rc && (await read(store, rc)),
      u = entry?.data;
    const now = Date.now(),
      eligible =
        u?.enabled &&
        u.lockUntil <= now &&
        (!u.mustChange || u.tempUntil > now);
    const matches = await matchesPassword(pw, eligible ? u.verifier : null);
    if (!eligible) throw new Problem(401, accessError);
    if (!matches) {
      const count = (u.lockUntil > 0 ? 0 : u.failed) + 1;
      u.failed = count;
      u.lockUntil = count >= 8 ? now + 15 * 60000 : 0;
      if ((await write(store, rc, u, entry.etag)).modified)
        throw new Problem(401, accessError);
      continue;
    }
    u.failed = 0;
    u.lockUntil = 0;
    const headers = issue(u, rc);
    if ((await write(store, rc, u, entry.etag)).modified)
      return json({ account: publicAccount(u) }, 200, headers);
  }
  throw new Problem(409, "Please try signing in again.");
}
async function session(req, store) {
  const content =
    (req.headers.get("cookie") || "")
      .split(/;\s*/)
      .find((c) => c.startsWith(cookieName + "="))
      ?.slice(cookieName.length + 1) || "";
  const match = /^([A-Z0-9]{2,20})\.([A-Za-z0-9_-]{43})$/.exec(content);
  if (!match) return null;
  const rc = match[1],
    hash = digest(match[2]).toString("hex"),
    entry = await read(store, rc),
    u = entry?.data,
    now = Date.now();
  if (
    !u?.enabled ||
    (u.mustChange && u.tempUntil <= now) ||
    !u.sessions.some((s) => s.hash === hash && s.expires > now)
  )
    return null;
  return { rc, u, hash, etag: entry.etag };
}
export async function authorizedUser(req, store) {
  const s = await session(req, store);
  return s && !s.u.mustChange
    ? { recordCard: s.u.label, roles: [roleOf(s.u)] }
    : null;
}
async function accountSession(req, store, data) {
  for (let n = 0; n < 5; n++) {
    const sess = await session(req, store);
    if (req.method === "GET")
      return json({ account: sess ? publicAccount(sess.u) : null });
    if (!sess && data.action === "logout")
      return json({ ok: true }, 200, emptyCookie());
    requireValue(sess, "Please sign in again.", 401);
    const { rc, u, hash, etag } = sess;
    if (data.action === "logout") {
      u.sessions = u.sessions.filter((s) => s.hash !== hash);
      if ((await write(store, rc, u, etag)).modified)
        return json({ ok: true }, 200, emptyCookie());
      continue;
    }
    requireValue(data.action === "password", "Unknown account action.");
    requireValue(
      safePassword(data.newPassword),
      "Choose a password of 10 to 128 characters.",
    );
    if (!u.mustChange) {
      requireValue(
        typeof data.oldPassword === "string" &&
          data.oldPassword.length <= 128 &&
          (await matchesPassword(data.oldPassword, u.verifier)),
        "The current password is incorrect.",
        400,
      );
    }
    requireValue(
      !(await matchesPassword(data.newPassword, u.verifier)),
      "Choose a different new password.",
    );
    u.verifier = await hashPassword(data.newPassword);
    u.mustChange = false;
    u.tempUntil = 0;
    u.failed = 0;
    u.lockUntil = 0;
    u.revision++;
    const headers = issue(u, rc, true);
    if ((await write(store, rc, u, etag)).modified)
      return json({ account: publicAccount(u) }, 200, headers);
  }
  throw new Problem(409, "Your account changed. Sign in again to continue.");
}
function viewStaff(u) {
  return {
    recordCard: u.label,
    name: u.displayName,
    owner: u.owner,
    enabled: u.enabled,
    mustChange: u.mustChange,
    revision: u.revision,
  };
}
async function staff(req, store, data, env) {
  const sess = await session(req, store);
  requireValue(sess && !sess.u.mustChange, "Please sign in again.", 401);
  requireValue(
    sess.u.owner,
    "Only the register administrator can manage staff access.",
    403,
  );
  if (req.method === "GET") {
    const staff = [];
    for await (const page of store.list({ prefix: "users/", paginate: true })) {
      const users = await Promise.all(
        page.blobs.map((b) =>
          store.get(b.key, { type: "json", consistency: "strong" }),
        ),
      );
      staff.push(...users.filter(Boolean).map(viewStaff));
    }
    return json({
      staff: staff.sort((a, b) =>
        a.recordCard.localeCompare(b.recordCard, undefined, { numeric: true }),
      ),
    });
  }
  const rc = normalizeCard(data.recordCard);
  requireValue(rc, "Enter a valid record card number.");
  requireValue(
    rc !== sess.rc && rc !== normalizeCard(env.TRACKER_OWNER_RC),
    "Manage your own password from the Password button.",
    403,
  );
  const entry = await read(store, rc);
  if (data.action === "create") {
    requireValue(
      !entry,
      "An account already exists for that record card number.",
      409,
    );
    const name = typeof data.name === "string" ? data.name.trim() : "";
    requireValue(
      name.length <= 100 && !/[\u0000-\u001f]/.test(name),
      "Check the staff name.",
    );
    const password = randomBytes(18).toString("base64url");
    const u = freshAccount(
      cardLabel(data.recordCard),
      name,
      false,
      await hashPassword(password),
    );
    requireValue(
      (await write(store, rc, u, null)).modified,
      "This record card was just added. Refresh the staff list.",
      409,
    );
    return json(
      {
        staff: viewStaff(u),
        temporaryPassword: password,
        expiresAt: u.tempUntil,
      },
      201,
    );
  }
  const u = entry?.data;
  requireValue(u && !u.owner, "This staff account could not be changed.", 404);
  requireValue(
    u.revision === data.revision,
    "This account changed. Reopen Staff access and try again.",
    409,
  );
  requireValue(
    ["suspend", "reset", "reactivate"].includes(data.action),
    "Unknown access action.",
  );
  requireValue(
    data.action === "reactivate" ? !u.enabled : u.enabled,
    "Refresh the staff account status.",
    409,
  );
  u.revision++;
  u.sessions = [];
  u.failed = 0;
  u.lockUntil = 0;
  let password;
  if (data.action === "suspend") {
    u.enabled = false;
  } else {
    password = randomBytes(18).toString("base64url");
    u.verifier = await hashPassword(password);
    u.mustChange = true;
    u.tempUntil = Date.now() + tempLifetime;
    u.enabled = true;
  }
  requireValue(
    (await write(store, rc, u, entry.etag)).modified,
    "The account changed. Refresh and try again.",
    409,
  );
  return json({
    staff: viewStaff(u),
    temporaryPassword: password,
    expiresAt: password ? u.tempUntil : undefined,
  });
}
export async function handleAccess(req, { store, env = {} }) {
  try {
    const path = new URL(req.url).pathname;
    requireValue(
      ["GET", "POST"].includes(req.method),
      "Method unavailable.",
      405,
    );
    const data = req.method === "POST" ? await readJson(req) : {};
    if (path === "/api/login") {
      requireValue(req.method === "POST", "Sign in using the form.", 405);
      return await signIn(store, data, env);
    }
    if (path === "/api/session") return await accountSession(req, store, data);
    if (path === "/api/staff") return await staff(req, store, data, env);
    throw new Problem(404, "Page not found.");
  } catch (error) {
    return failure(error);
  }
}
